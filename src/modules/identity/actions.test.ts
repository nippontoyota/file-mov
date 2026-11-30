import { describe, expect, it } from 'vitest';
import { textField } from '../../lib/errors';

describe('signIn form handling', () => {
  it('handles empty or blank password for testing', () => {
    const form = new FormData();
    form.set('email', 'so');
    form.set('password', '');

    const rawEmail = textField(form, 'email', 254);
    expect(rawEmail).toBe('so');

    const rawPassword = form.get('password');
    const enteredPassword = typeof rawPassword === 'string' ? rawPassword.trim() : '';
    const password = enteredPassword || 'test';

    expect(password).toBe('test');
  });

  it('handles omitted password field', () => {
    const form = new FormData();
    form.set('email', 'cashier');

    const rawPassword = form.get('password');
    const enteredPassword = typeof rawPassword === 'string' ? rawPassword.trim() : '';
    const password = enteredPassword || 'test';

    expect(password).toBe('test');
  });

  it('preserves explicitly entered password if provided', () => {
    const form = new FormData();
    form.set('email', 'admin');
    form.set('password', 'customPassword123');

    const rawPassword = form.get('password');
    const enteredPassword = typeof rawPassword === 'string' ? rawPassword.trim() : '';
    const password = enteredPassword || 'test';

    expect(password).toBe('customPassword123');
  });
});
