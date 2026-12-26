import {AppError} from '../../../core/errors/AppError';
import {BehMellatAdapter} from './adapters/BehMellatAdapter';
import {PosAdapter, PosTransactionResult} from './PosAdapter';
import {SettingsService} from '../../settings/settings.service';

/** In-memory session store for POS handshakes (single-node; swap for Redis in multi-instance). */
const sessions = new Map<
    string,
    {amount: number; terminalId: string; status: 'pending' | 'approved' | 'failed'; createdAt: number}
>();

/** Charges by the id the till chose before asking, so a till that lost the reply can find its charge. */
type StartedCharge = Awaited<ReturnType<PosService['startCharge']>>;
const requests = new Map<
    string,
    {status: 'starting' | 'started' | 'failed'; charge: Promise<StartedCharge>; amount: number; createdAt: number}
>();
const requestKey = (employeeId: string, requestId: string) => `${employeeId}:${requestId.toLowerCase()}`;

const SESSION_TTL_MS = 15 * 60 * 1000;

export class PosService {
    private adapter: PosAdapter = new BehMellatAdapter();
    private settings = new SettingsService();

    private purgeExpired() {
        const now = Date.now();
        for (const [key, val] of sessions.entries()) {
            if (now - val.createdAt > SESSION_TTL_MS) sessions.delete(key);
        }
        for (const [key, val] of requests.entries()) {
            if (now - val.createdAt > SESSION_TTL_MS) requests.delete(key);
        }
    }

    /**
     * Start a card-terminal payment for amount (IRR, whole rials).
     * Returns a reference the cashier uses to confirm after the terminal responds.
     * Repeating a requestId returns the first charge instead of starting another.
     */
    async initiate(amount: number, terminalId?: string, request?: {employeeId: string; requestId: string}) {
        this.purgeExpired();
        const rounded = Math.round(amount);
        if (!Number.isFinite(rounded) || rounded <= 0) {
            throw new AppError('POS amount must be a positive number (IRR)', 400);
        }
        if (!request) return this.startCharge(rounded, terminalId);

        const key = requestKey(request.employeeId, request.requestId);
        const known = requests.get(key);
        if (known) {
            if (known.amount !== rounded) {
                throw new AppError('This requestId was already used for another amount', 409);
            }
            return known.charge;
        }
        // Registered before the terminal is contacted, so a lookup never misses a charge under way
        const entry = {
            status: 'starting' as 'starting' | 'started' | 'failed',
            charge: this.startCharge(rounded, terminalId),
            amount: rounded,
            createdAt: Date.now(),
        };
        requests.set(key, entry);
        try {
            const charge = await entry.charge;
            entry.status = 'started';
            return charge;
        } catch (error) {
            entry.status = 'failed';
            throw error;
        }
    }

    /** What became of a charge whose reply the till lost. Never contacts the terminal. */
    async findRequest(employeeId: string, requestId: string) {
        this.purgeExpired();
        const entry = requests.get(requestKey(employeeId, requestId));
        if (!entry) {
            throw new AppError('No card payment was started with this requestId', 404, {
                code: 'POS_REQUEST_NOT_FOUND',
            });
        }
        if (entry.status !== 'started') return {status: entry.status};
        const {referenceCode, amount} = await entry.charge;
        return {status: entry.status, referenceCode, amount};
    }

    private async startCharge(rounded: number, terminalId?: string) {
        const terminal =
            (terminalId || (await this.settings.getIntegration('pos_terminal_id')) || 'DEFAULT').trim();

        const result = await this.adapter.initiatePayment({
            amount: rounded,
            terminalId: terminal,
            invoiceId: `INV-${Date.now()}`,
        });

        if (!result.success || !result.referenceCode) {
            throw new AppError(result.message || 'POS terminal rejected the request', 502, {
                code: 'POS_START_REJECTED',
            });
        }

        sessions.set(result.referenceCode, {
            amount: rounded,
            terminalId: terminal,
            status: 'pending',
            createdAt: Date.now(),
        });

        return {
            referenceCode: result.referenceCode,
            amount: rounded,
            currency: 'IRR',
            terminalId: terminal,
            status: 'pending' as const,
            message:
                result.message ||
                'Send the customer to the terminal. Confirm success when the bank slip prints.',
        };
    }

    /** Poll / mark terminal outcome. In production, checkStatus talks to the acquirer. */
    async confirm(referenceCode: string, approved: boolean = true): Promise<PosTransactionResult & {amount?: number}> {
        this.purgeExpired();
        if (!referenceCode?.trim()) throw new AppError('POS reference is required', 400);

        const session = sessions.get(referenceCode);
        if (!session) {
            // Distinct code: retrying cannot help, the cashier has to check the terminal slip
            throw new AppError('This card payment is no longer known to the server', 404, {
                code: 'POS_SESSION_NOT_FOUND',
            });
        }

        if (approved) {
            session.status = 'approved';
            const remote = await this.adapter.checkStatus(referenceCode);
            return {
                success: true,
                referenceCode,
                amount: session.amount,
                message: remote.message || 'POS payment approved',
            };
        }

        session.status = 'failed';
        sessions.delete(referenceCode);
        return {success: false, referenceCode, message: 'POS payment cancelled or failed'};
    }

    async getStatus(referenceCode: string) {
        this.purgeExpired();
        const session = sessions.get(referenceCode);
        if (session) {
            return {
                referenceCode,
                amount: session.amount,
                currency: 'IRR',
                status: session.status,
                terminalId: session.terminalId,
            };
        }
        const remote = await this.adapter.checkStatus(referenceCode);
        return {
            referenceCode,
            status: remote.success ? 'approved' : 'unknown',
            message: remote.message,
        };
    }
}
