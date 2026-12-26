import React from 'react';
import {fireEvent, render, screen, waitFor} from '@testing-library/react';
import {AddBatchForm} from '@/components/forms/AddBatchForm';
import {LossReportForm} from '@/components/forms/LossReportForm';

const ID = '3f2b8c1e-5d47-4a9b-8c6e-1f2a3b4c5d6e';
const mockGet = jest.fn();
const mockPost = jest.fn();

jest.mock('next-intl', () => ({
    useTranslations: (ns: string) => jest.requireActual('./helpers').translator(ns),
}));
jest.mock('@/context/AuthContext', () => ({
    useAuth: () => ({user: {id: 'u1', currentBranchId: null}}),
}));
jest.mock('@/hooks/useAPI', () => {
    const api = {get: (...a: unknown[]) => mockGet(...a), post: (...a: unknown[]) => mockPost(...a)};
    return {useApi: () => api};
});

beforeEach(() => {
    mockPost.mockReset();
    mockGet.mockReset().mockResolvedValue({items: [{id: ID, name: 'Main'}], totalPages: 1});
});

const set = (el: HTMLElement, value: string) => fireEvent.change(el, {target: {value}});

it('add batch: accepts blank prices, and stays open with its values when the server refuses', async () => {
    const onSuccess = jest.fn();
    mockPost.mockResolvedValueOnce(undefined).mockResolvedValueOnce({id: 'b'});
    render(<AddBatchForm drugId="d1" onSuccess={onSuccess} onCancel={jest.fn()} />);
    set(await screen.findByLabelText('Branch'), ID);
    set(screen.getByLabelText('Expiration Date'), '2030-01-01');
    set(screen.getByLabelText('Stock'), '7');
    fireEvent.click(screen.getByRole('button', {name: 'Add Batch'}));

    await waitFor(() => expect(mockPost).toHaveBeenCalledTimes(1));
    expect(mockPost.mock.calls[0][1]).toMatchObject({count: 7, purchasePrice: undefined, sellingPrice: undefined});
    await waitFor(() => expect(screen.getByRole('button', {name: 'Add Batch'})).toBeEnabled());
    expect(onSuccess).not.toHaveBeenCalled();
    expect(screen.getByLabelText('Stock')).toHaveValue(7);

    fireEvent.click(screen.getByRole('button', {name: 'Add Batch'}));
    await waitFor(() => expect(onSuccess).toHaveBeenCalledTimes(1));
});

it('loss report: stays open with its values when the server refuses', async () => {
    const onSuccess = jest.fn();
    mockPost.mockResolvedValue(undefined);
    render(<LossReportForm onSuccess={onSuccess} onCancel={jest.fn()} />);
    set(await screen.findByLabelText('Select Drug'), ID);
    set(screen.getByLabelText('Quantity Lost'), '2');
    set(screen.getByLabelText('Reason for Loss'), 'Broken');
    fireEvent.click(screen.getByRole('button', {name: 'Report Loss'}));
    await waitFor(() => expect(mockPost).toHaveBeenCalled());
    await waitFor(() => expect(screen.getByRole('button', {name: 'Report Loss'})).toBeEnabled());
    expect(onSuccess).not.toHaveBeenCalled();
    expect(screen.getByLabelText('Reason for Loss')).toHaveValue('Broken');
});
