import '@testing-library/jest-dom/vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it } from 'vitest';
import { AuthForm } from '../components/auth-form';

afterEach(cleanup);

it('ties each validation error to its field', async () => {
  render(<AuthForm registerMode />);
  const name = screen.getByLabelText('Your name');
  const email = screen.getByLabelText(/^Email address/);
  const password = screen.getByLabelText('Password');
  expect(password).toBeValid();
  expect(password).not.toHaveAccessibleDescription();
  fireEvent.change(name, { target: { value: 'a'.repeat(81) } });
  fireEvent.change(email, { target: { value: 'not an address' } });
  fireEvent.change(password, { target: { value: 'short' } });
  fireEvent.submit(password.closest('form')!);
  await screen.findByText('Use at least 12 characters');
  for (const field of [name, email, password])
    expect(field).toHaveAttribute('aria-invalid', 'true');
  expect(password).toHaveAccessibleDescription('Use at least 12 characters');
  expect(password).toHaveAccessibleName('Password');
});
