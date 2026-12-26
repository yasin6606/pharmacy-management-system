import React from 'react';
import {fireEvent, render, screen} from '@testing-library/react';
import {Sidebar} from '@/components/ui/Sidebar';

const mockLogout = jest.fn();
let mockUnfinished = false;
let mockRole = 'junior';

jest.mock('next-intl', () => ({
    useTranslations: (ns: string) => jest.requireActual('./helpers').translator(ns),
}));
jest.mock('@/navigation', () => ({
    Link: ({children, href}: any) => <a href={href}>{children}</a>,
    usePathname: () => '/dashboard',
}));
jest.mock('@/context/AuthContext', () => ({
    useAuth: () => ({user: {id: 'u1', fullName: 'A', role: mockRole}, logout: mockLogout}),
}));
jest.mock('@/context/SalesTabsContext', () => ({
    useSalesTabs: () => ({hasUnfinishedPayment: mockUnfinished}),
}));
jest.mock('@/components/ui/ThemeToggle', () => ({ThemeToggle: () => null}));
jest.mock('@/components/ui/LanguageSwitcher', () => ({LanguageSwitcher: () => null}));
// The dialog's transitions are not under test
jest.mock('@/components/ui/Modal', () => ({
    Modal: ({open, children}: any) => (open ? <div role="dialog">{children}</div> : null),
}));

beforeEach(() => mockLogout.mockReset());

it.each(['junior', 'senior'])('links %s to settings and operations', (role) => {
    mockRole = role;
    render(<Sidebar />);
    expect(screen.getAllByText('Settings').length).toBeGreaterThan(0);
    expect(screen.getAllByText('Operations').length).toBeGreaterThan(0);
    expect(screen.queryByText('Employees')).toBeNull();
});

it('logs out directly when nothing is unfinished', () => {
    mockUnfinished = false;
    render(<Sidebar />);
    fireEvent.click(screen.getAllByRole('button', {name: 'Logout'})[0]);
    expect(mockLogout).toHaveBeenCalledTimes(1);
});

it('warns before a logout that would discard a card payment', () => {
    mockUnfinished = true;
    render(<Sidebar />);
    fireEvent.click(screen.getAllByRole('button', {name: 'Logout'})[0]);
    expect(mockLogout).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', {name: 'Log out anyway'}));
    expect(mockLogout).toHaveBeenCalledTimes(1);
});
