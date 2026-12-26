import React from 'react';
import {act, fireEvent, render, screen, waitFor} from '@testing-library/react';
import {PatientBasket} from '@/components/forms/PatientBasket';
import {SalesTabsProvider, useSalesTabs} from '@/context/SalesTabsContext';
import {clearStoredSalesTabs, SALES_TABS_STORAGE_KEY} from '@/lib/salesTabsStorage';
import {ApiError} from '@/lib/api';

const mockGet = jest.fn();
const mockPost = jest.fn();
const mockApiPost = jest.fn();
let mockUserId = 'u1';

jest.mock('next-intl', () => ({
    useTranslations: (ns: string) => jest.requireActual('./helpers').translator(ns),
    useLocale: () => 'en',
}));
jest.mock('@/context/AuthContext', () => ({
    useAuth: () => ({user: {id: mockUserId, role: 'junior', currentBranchId: 'b1'}}),
}));
jest.mock('@/hooks/useAPI', () => {
    const api = {
        get: (...a: unknown[]) => mockGet(...a),
        post: (...a: unknown[]) => mockPost(...a),
        handleError: jest.fn(),
    };
    return {useApi: () => api};
});
jest.mock('@/lib/api', () => ({
    ...jest.requireActual('@/lib/api'),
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

beforeEach(() => {
    sessionStorage.clear();
    sessionStorage.setItem('token', 'x');
    mockUserId = 'u1';
    confirmResult = {success: true};
    mockPost.mockReset();
    mockApiPost.mockReset().mockResolvedValue({success: false});
    mockGet.mockImplementation(async (url: string) =>
        url === '/settings/franchise'
            ? {franchiseAmount: 500, insuranceCoveragePercent: 50, hasFranchise: true}
            : [batch]
    );
    mockPost.mockImplementation(async (url: string, body: any) => {
        if (url.endsWith('/initiate')) return {referenceCode: 'REF-1', amount: body.amount};
        if (url.endsWith('/confirm')) return confirmResult;
        return {basketId: 'x'};
    });
});

describe('PatientBasket card payments', () => {
    it('charges the server-side fee and locks everything that changes the total', async () => {
        renderTill();
        await startCharge();
        expect(mockPost).toHaveBeenCalledWith('/integrations/pos/initiate', {amount: 1500});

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
            expect(mockPost).toHaveBeenCalledWith(
                '/sales/batch',
                expect.objectContaining({
                    items: [expect.objectContaining({drugBatchId: 'batch-1', quantity: 1})],
                    payment: expect.objectContaining({method: 'pos', posReference: 'REF-1'}),
                })
            )
        );
    });

    it.each([
        ['the request fails', undefined],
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
        mockPost.mockImplementation(() => new Promise((r) => (finish = r)));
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
        clearStoredSalesTabs();
        click('add tab');
        await act(async () => {});
        expect(sessionStorage.getItem(SALES_TABS_STORAGE_KEY)).toBeNull();
        other.unmount();
    });
});
