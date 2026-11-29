import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import LoadingIndicator from './LoadingIndicator';

describe('LoadingIndicator', () => {
  it('says what is waited for as a status, with a spinner that is not read out', () => {
    render(<LoadingIndicator label="Loading" />);

    expect(screen.getByRole('status').textContent).toBe('Loading');
    expect(screen.getByRole('status').querySelectorAll('[aria-hidden="true"]')).toHaveLength(1);
  });
});
