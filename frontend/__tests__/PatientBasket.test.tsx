import React from 'react';
import {act, fireEvent, render, screen, waitFor} from '@testing-library/react';
import {PatientBasket} from '@/components/forms/PatientBasket';
import {SalesTabsProvider, useSalesTabs} from '@/context/SalesTabsContext';
import {clearStoredSalesTabs, salesTabsStorageKey} from '@/lib/salesTabsStorage';
import {ApiError} from '@/lib/api';

const mockGet = jest.fn();
const mockApiGet = jest.fn();
const mockApiPost = jest.fn();
let mockUserId = 'u1';

jest.mock('next-intl', () => ({
    useTranslations: (ns: string) => jest.requireActual('./helpers').translator(ns),
    useLocale: () => 'en',
}));
jest.mock('@/navigation', () => ({Link: ({children}: any) => <a>{children}</a>}));
jest.mock('@/context/AuthContext', () => ({
    useAuth: () => ({user: {id: mockUserId, role: 'junior', currentBranchId: 'b1'}}),
}));
jest.mock('@/hooks/useAPI', () => {
    const api = {
        get: (...a: unknown[]) => mockGet(...a),
        handleError: jest.fn(),
    };
    return {useApi: () => api};
});
jest.mock('@/lib/api', () => ({
    ...jest.requireActual('@/lib/api'),
    apiGet: (...a: unknown[]) => mockApiGet(...a),
    apiPost: (...a: unknown[]) => mockApiPost(...a),
}));

const batch = {
    id: 'batch-1',
    count: 10,
    sellingPrice: '1000',
    drug: {name: 'Aspirin', company: 'Bayer', insuranceEligible: true},
};

function Till() {
    const {tabs, activeTabId, addTab, removeTab, setActiveTabId} = useSalesTabs();
    return (
        <>
            <button onClick={addTab}>add tab</button>
            {tabs.map((t) => (
                <button key={t.id} onClick={() => setActiveTabId(t.id)}>{`tab ${t.id}`}</button>
            ))}
            {activeTabId && (
                <PatientBasket
                    key={activeTabId}
                    tabId={activeTabId}
                    patientLabel="P"
                    onRemoveTab={() => removeTab(activeTabId)}
                />
            )}
        </>
    );
}

const renderTill = () =>
    render(
        <SalesTabsProvider>
            <Till />
        </SalesTabsProvider>
    );
const click = (name: string | RegExp) => fireEvent.click(screen.getByRole('button', {name}));
const button = (name: string | RegExp) => screen.getByRole('button', {name}) as HTMLButtonElement;

async function startCharge() {
    click('add tab');
    fireEvent.click(await screen.findByRole('button', {name: /Aspirin/}));
    click('POS');
    await waitFor(() => expect(button('Initiate POS').disabled).toBe(false));
    click('Initiate POS');
    await screen.findByText('REF-1');
}

let confirmResult: unknown;
let saleError: Error | undefined;
let startError: Error | undefined;
let prices: Record<string, string | null>;
const sales = () => mockApiPost.mock.calls.filter(([url]) => url === '/sales/batch').map(([, body]) => body);
const sellOne = async () => {
    click('add tab');
    fireEvent.click(await screen.findByRole('button', {name: /Aspirin/}));
    await waitFor(() => expect(button('Complete Sale').disabled).toBe(false));
    click('Complete Sale');
};

beforeEach(() => {
    sessionStorage.clear();
    sessionStorage.setItem('token', 'x');
    mockUserId = 'u1';
    confirmResult = {success: true};
    startError = undefined;
    mockApiGet.mockReset();
    saleError = undefined;
    prices = {'batch-1': '1000'};
    mockApiPost.mockReset().mockImplementation(async (url: string, body: any) => {
        if (url.endsWith('/confirm')) {
            if (confirmResult instanceof Error) throw confirmResult;
            return body.approved ? confirmResult : {success: false};
        }
        if (url.endsWith('/initiate')) {
            if (startError) throw startError;
            return {referenceCode: 'REF-1', amount: body.amount};
        }
        if (saleError) throw saleError;
        return {basketId: 'x'};
    });
    mockGet.mockImplementation(async (url: string) =>
        url === '/settings/franchise'
            ? {franchiseAmount: 500, insuranceCoveragePercent: 50, hasFranchise: true}
            : [{...batch, sellingPrice: prices['batch-1']}]
    );
});

describe('PatientBasket card payments', () => {
    it('charges the server-side fee and locks everything that changes the total', async () => {
        renderTill();
        await startCharge();
        expect(mockApiPost).toHaveBeenCalledWith('/integrations/pos/initiate', {
            amount: 1500,
            requestId: expect.any(String),
        });

        const expectLocked = () => {
            expect(button(/Aspirin/).disabled).toBe(true);
            expect(button('Tamin').disabled).toBe(true);
            expect(button('Cash').disabled).toBe(true);
        };
        expectLocked();
        expect(button('Complete Sale').disabled).toBe(true);

        click('Terminal approved');
        await screen.findByText(/Card payment approved/);
        expectLocked();

        click('Complete Sale');
        await waitFor(() =>
            expect(mockApiPost).toHaveBeenCalledWith(
                '/sales/batch',
                expect.objectContaining({
                    expectedPatientShare: 1500,
                    items: [expect.objectContaining({drugBatchId: 'batch-1', quantity: 1})],
                    payment: expect.objectContaining({method: 'pos', posReference: 'REF-1'}),
                })
            )
        );
    });

    it.each([
        ['the request fails', new ApiError(0, 'offline')],
        ['the server says no', {success: false}],
    ])('keeps the charge pending when confirming and %s', async (_, result) => {
        confirmResult = result;
        renderTill();
        await startCharge();
        click('Terminal approved');
        await screen.findByText(/could not be confirmed/);
        expect(button('Complete Sale').disabled).toBe(true);
        expect(button(/Aspirin/).disabled).toBe(true);

        confirmResult = {success: true};
        click('Terminal approved');
        await screen.findByText(/Card payment approved/);
    });

    it('unlocks only once a cancel has gone through', async () => {
        renderTill();
        await startCharge();
        mockApiPost.mockRejectedValueOnce(new ApiError(0, 'offline'));
        click('Cancel / decline');
        await screen.findByText(/could not be confirmed/);
        expect(button(/Aspirin/).disabled).toBe(true);

        click('Cancel / decline');
        await screen.findByRole('button', {name: 'Retry POS'});
        expect(mockApiPost).toHaveBeenLastCalledWith('/integrations/pos/confirm', {
            referenceCode: 'REF-1',
            approved: false,
        });
        expect(button(/Aspirin/).disabled).toBe(false);
    });

    it('uses the configured insurance coverage', async () => {
        renderTill();
        click('add tab');
        fireEvent.click(await screen.findByRole('button', {name: /Aspirin/}));
        click('Tamin');
        expect(await screen.findByText('Insurance share (50%)')).toBeInTheDocument();
        // 1000 - 50% + 500 fee
        expect(screen.getByText('Patient pays').nextSibling).toHaveTextContent('1,000 IRR');
    });
});

describe('patient tab persistence', () => {
    it('keeps an approved payment when switching tabs and after a remount', async () => {
        const view = renderTill();
        await startCharge();
        click('Terminal approved');
        await screen.findByText(/Card payment approved/);

        click('add tab');
        expect(screen.queryByText(/Card payment approved/)).toBeNull();
        click('tab 1');
        expect(screen.getByText(/REF-1/)).toBeInTheDocument();
        await act(async () => {});

        view.unmount();
        renderTill();
        expect(await screen.findByText(/REF-1/)).toBeInTheDocument();
        click('add tab');
        expect(screen.getByRole('button', {name: 'tab 3'})).toBeInTheDocument();
        await act(async () => {});
    });

    it('does not submit twice when leaving a tab while its sale is being saved', async () => {
        let finish: (v: unknown) => void = () => {};
        renderTill();
        click('add tab');
        fireEvent.click(await screen.findByRole('button', {name: /Aspirin/}));
        await waitFor(() => expect(button('Complete Sale').disabled).toBe(false));
        mockApiPost.mockImplementation(() => new Promise((r) => (finish = r)));
        click('Complete Sale');
        click('add tab');
        click('tab 1');
        expect(button('Saving...').disabled).toBe(true);
        await act(async () => finish({basketId: 'x'}));
        expect(screen.queryByRole('button', {name: 'tab 1'})).toBeNull();
    });

    it('is not shown to another user and is not rewritten after logout', async () => {
        const view = renderTill();
        click('add tab');
        await act(async () => {});
        view.unmount();
        mockUserId = 'u2';
        const other = renderTill();
        expect(screen.queryByRole('button', {name: 'tab 1'})).toBeNull();

        sessionStorage.removeItem('token');
        clearStoredSalesTabs('u2');
        click('add tab');
        await act(async () => {});
        expect(sessionStorage.getItem(salesTabsStorageKey('u2'))).toBeNull();
        other.unmount();
    });
});

describe('sales whose outcome is unknown', () => {
    it.each([
        ['the reply is lost', new ApiError(0, 'offline')],
        ['the server errors', new ApiError(503, 'down')],
        ['the session expires', new ApiError(401, 'expired')],
    ])('repeats the identical request when %s, and stays locked until then', async (_, error) => {
        saleError = error;
        renderTill();
        await sellOne();
        await screen.findByText(/could not confirm whether this sale was saved/);
        expect(screen.queryByRole('button', {name: 'Complete Sale'})).toBeNull();
        expect(button(/Aspirin/).disabled).toBe(true);

        saleError = undefined;
        click('Send again');
        await waitFor(() => expect(screen.queryByRole('button', {name: 'tab 1'})).toBeNull());
        const [first, second] = sales();
        expect(first.requestId).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
        expect(second).toEqual(first);
    });

    it('records the request before sending it, so a reload mid-save resumes the same sale', async () => {
        let storedWhenSent = '';
        let finish: (v: unknown) => void = () => {};
        mockApiPost.mockImplementation((_url: string) => {
            storedWhenSent = sessionStorage.getItem(salesTabsStorageKey('u1')) ?? '';
            return new Promise((r) => (finish = r));
        });
        const view = renderTill();
        await sellOne();
        const first = sales()[0];
        expect(storedWhenSent).toContain(first.requestId);

        view.unmount();
        renderTill();
        await screen.findByText(/could not confirm/);
        // A late reply to the old page must not disturb the restored tabs
        await act(async () => finish({basketId: 'x'}));
        expect(sessionStorage.getItem(salesTabsStorageKey('u1'))).toContain(first.requestId);
        click('Send again');
        expect(sales()[1]).toEqual(first);
        await act(async () => finish({basketId: 'x'}));
        expect(screen.queryByRole('button', {name: 'tab 1'})).toBeNull();
    });

    it('unlocks by hand in two steps, with a new id only once the basket differs', async () => {
        saleError = new ApiError(500, 'boom');
        renderTill();
        await sellOne();
        await screen.findByText(/could not confirm/);
        click('Unlock basket');
        click('Not recorded, unlock basket');
        saleError = new ApiError(400, 'Insufficient stock');
        click('Complete Sale');
        await waitFor(() => expect(button('Complete Sale').disabled).toBe(false));
        click(/Aspirin/);
        click('Complete Sale');
        await waitFor(() => expect(sales()).toHaveLength(3));
        const [a, b, d] = sales();
        expect(b.requestId).toBe(a.requestId);
        expect(d.requestId).not.toBe(a.requestId);
        expect(d.items[0].quantity).toBe(2);
        expect(b.replacesRequestIds).toEqual([]);
        expect(d.replacesRequestIds).toEqual([a.requestId]);
        await act(async () => {});
    });
});

it('stops a basket that was already recorded without asking for a refund', async () => {
    renderTill();
    await startCharge();
    click('Terminal approved');
    await screen.findByText(/Card payment approved/);
    saleError = new ApiError(409, 'recorded', undefined, 'SALE_ALREADY_RECORDED');
    click('Complete Sale');
    await screen.findByText(/already recorded/);
    expect(screen.queryByText('Cancel card payment')).toBeNull();
    expect(button('Complete Sale').disabled).toBe(true);
    expect(button('Initiate POS').disabled).toBe(true);
    expect(button(/Aspirin/).disabled).toBe(true);
});

describe('totals that changed on the server', () => {
    it('reloads prices and asks the cashier to check the new total', async () => {
        renderTill();
        click('add tab');
        fireEvent.click(await screen.findByRole('button', {name: /Aspirin/}));
        await waitFor(() => expect(button('Complete Sale').disabled).toBe(false));
        prices['batch-1'] = '3000';
        saleError = new ApiError(409, 'changed', undefined, 'SALE_TOTAL_CHANGED');
        click('Complete Sale');
        await screen.findByText(/Prices or fees have changed/);
        await waitFor(() => expect(screen.getByText('Patient pays').nextSibling).toHaveTextContent('3,500 IRR'));

        saleError = undefined;
        click('Complete Sale');
        await waitFor(() => expect(sales()).toHaveLength(2));
        expect(sales()[1].expectedPatientShare).toBe(3500);
        await act(async () => {});
    });

    it('keeps a card charge locked and offers the refund path', async () => {
        renderTill();
        await startCharge();
        click('Terminal approved');
        await screen.findByText(/Card payment approved/);
        prices['batch-1'] = '3000';
        saleError = new ApiError(409, 'changed', undefined, 'SALE_TOTAL_CHANGED');
        click('Complete Sale');
        await screen.findByText(/no longer matches the amount charged/);
        expect(button('Complete Sale').disabled).toBe(true);
        expect(button(/Aspirin/).disabled).toBe(true);
        click('Cancel card payment');
        click('Refunded, unlock basket');
        await waitFor(() => expect(button(/Aspirin/).disabled).toBe(false));
    });

    it('shows a mismatch when prices changed before a reload', async () => {
        const view = renderTill();
        await startCharge();
        view.unmount();
        prices['batch-1'] = '3000';
        renderTill();
        await screen.findByText(/no longer matches the amount charged/);
    });
});

it('lets go of a card reference used by another sale without cancelling that charge', async () => {
    renderTill();
    await startCharge();
    click('Terminal approved');
    await screen.findByText(/Card payment approved/);
    saleError = new ApiError(409, 'used', undefined, 'POS_REFERENCE_USED');
    click('Complete Sale');
    await screen.findByText(/already belongs to another sale/);
    click('Cancel card payment');
    click('Unlock basket');
    expect(button(/Aspirin/).disabled).toBe(false);
    expect(mockApiPost).not.toHaveBeenCalledWith(
        '/integrations/pos/confirm',
        expect.objectContaining({approved: false})
    );
});

it('lets the cashier keep a charge the server has forgotten', async () => {
    renderTill();
    await startCharge();
    confirmResult = new ApiError(404, 'gone', undefined, 'POS_SESSION_NOT_FOUND');
    click('Terminal approved');
    await screen.findByText(/no longer has this charge/);
    expect(button('Complete Sale').disabled).toBe(true);
    click('Terminal approved, keep reference');
    await waitFor(() => expect(button('Complete Sale').disabled).toBe(false));
    click('Complete Sale');
    await waitFor(() => expect(sales()[0].payment.posReference).toBe('REF-1'));
});

it('does not offer expired batches or sell one already in the basket', async () => {
    const view = renderTill();
    click('add tab');
    fireEvent.click(await screen.findByRole('button', {name: /Aspirin/}));
    view.unmount();
    mockGet.mockImplementation(async (url: string) =>
        url === '/settings/franchise'
            ? {franchiseAmount: 0, insuranceCoveragePercent: 50, hasFranchise: false}
            : [{...batch, expirationDate: '2020-01-01'}]
    );
    renderTill();
    await screen.findByText(/contains an expired batch/);
    expect(button(/Aspirin/)).toBeDisabled();
    expect(button(/Aspirin/)).toHaveTextContent('Expired');
    expect(button('Complete Sale').disabled).toBe(true);
});

it('does not offer batches without a price', async () => {
    prices['batch-1'] = null;
    renderTill();
    click('add tab');
    const row = await screen.findByRole('button', {name: /Aspirin/});
    expect(row).toBeDisabled();
    expect(row).toHaveTextContent('No price set');
});

it('can reduce a quantity that is above the current stock', async () => {
    const view = renderTill();
    click('add tab');
    const row = await screen.findByRole('button', {name: /Aspirin/});
    for (let i = 0; i < 5; i++) fireEvent.click(row);
    view.unmount();
    mockGet.mockImplementation(async (url: string) =>
        url === '/settings/franchise'
            ? {franchiseAmount: 0, insuranceCoveragePercent: 50, hasFranchise: false}
            : [{...batch, count: 2}]
    );
    renderTill();
    await screen.findByText(/Stock: 2/);
    const minus = screen.getByText('5').previousElementSibling as HTMLElement;
    fireEvent.click(minus);
    expect(screen.getByText('4')).toBeInTheDocument();
});

describe('a card charge whose start was interrupted', () => {
    const starts = () => mockApiPost.mock.calls.filter(([url]) => url.endsWith('/initiate'));
    const beginCharge = async () => {
        click('add tab');
        fireEvent.click(await screen.findByRole('button', {name: /Aspirin/}));
        click('POS');
        await waitFor(() => expect(button('Initiate POS').disabled).toBe(false));
        click('Initiate POS');
    };

    it('is found again after a refresh, without starting a second one', async () => {
        const view = renderTill();
        mockApiPost.mockImplementation(() => new Promise(() => {}));
        await beginCharge();
        view.unmount();
        mockApiGet.mockResolvedValue({status: 'started', referenceCode: 'REF-9', amount: 1500});
        renderTill();
        await screen.findByText('REF-9');
        expect(mockApiGet).toHaveBeenCalledWith(`/integrations/pos/requests/${starts()[0][1].requestId}`);
        expect(starts()).toHaveLength(1);
        expect(button(/Aspirin/).disabled).toBe(true);
    });

    it('stays locked after a lost reply until the server or the cashier settles it', async () => {
        startError = new ApiError(0, 'offline');
        renderTill();
        await beginCharge();
        await screen.findByText(/could not confirm whether the card payment started/);
        expect(button(/Aspirin/).disabled).toBe(true);
        expect(screen.queryByText('Nothing charged, unlock basket')).toBeNull();

        mockApiGet.mockRejectedValue(new ApiError(404, 'none', undefined, 'POS_REQUEST_NOT_FOUND'));
        click('Check again');
        await screen.findByText(/no record of this card payment/);
        expect(button(/Aspirin/).disabled).toBe(true);
        click('Nothing charged, unlock basket');
        expect(button(/Aspirin/).disabled).toBe(false);
        expect(starts()).toHaveLength(1);
    });

    it('unlocks at once when the terminal refused', async () => {
        startError = new ApiError(502, 'no', undefined, 'POS_START_REJECTED');
        renderTill();
        await beginCharge();
        await screen.findByRole('button', {name: 'Retry POS'});
        expect(button(/Aspirin/).disabled).toBe(false);
    });
});
