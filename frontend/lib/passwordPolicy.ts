/** Keep in sync with backend/src/core/utils/passwordPolicy.ts */
export function isValidPassword(password: string): boolean {
    return (
        password.length >= 8 &&
        password.length <= 128 &&
        /[A-Za-z]/.test(password) &&
        /[0-9]/.test(password)
    );
}
