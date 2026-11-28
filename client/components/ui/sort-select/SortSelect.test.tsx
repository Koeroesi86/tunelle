import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import SortSelect from './SortSelect';

const labels = {
  prefix: 'Sort',
  field: 'Sort by',
  direction: 'Direction',
  default: 'Default order',
  fields: { name: 'Name', year: 'Year' },
  directions: { asc: 'Ascending', desc: 'Descending' },
};

const renderSelect = (sort?: { field: 'name' | 'year'; direction: 'asc' | 'desc' }) => {
  const setSort = vi.fn();
  render(<SortSelect fields={['name', 'year']} labels={labels} sort={sort} setSort={setSort} />);
  return { setSort };
};

const toggle = () => screen.getByRole('button', { name: /^Sort/ });
const item = (name: string) => screen.getByRole('menuitemradio', { name });
const press = (key: string) => fireEvent.keyDown(document.activeElement ?? document.body, { key });
const focused = () => document.activeElement?.textContent;

describe('SortSelect', () => {
  it('gives the focus to the checked field when the menu opens', () => {
    renderSelect({ field: 'year', direction: 'asc' });

    fireEvent.click(toggle());

    expect(focused()).toBe('Year');
  });

  it('moves through the fields and the directions with the arrows, Home and End', () => {
    renderSelect({ field: 'year', direction: 'asc' });
    fireEvent.click(toggle());

    const seen = ['ArrowDown', 'ArrowUp', 'Home', 'ArrowUp', 'ArrowDown', 'End'].map((key) => {
      press(key);
      return focused();
    });

    expect(seen).toEqual(['Ascending', 'Year', 'Default order', 'Descending', 'Default order', 'Descending']);
  });

  it('leaves out the directions while the order is the default', () => {
    renderSelect();
    fireEvent.click(toggle());

    press('ArrowUp');

    expect(focused()).toBe('Year');
  });

  it.each(['Escape', 'Tab'])('closes with %s and gives the focus back to its button', (key) => {
    renderSelect();
    fireEvent.click(toggle());

    press(key);

    expect(screen.queryByRole('menu')).toBeNull();
    expect(document.activeElement).toBe(toggle());
  });

  it('gives the focus back to its button once a field is picked', () => {
    const { setSort } = renderSelect();
    fireEvent.click(toggle());

    fireEvent.click(item('Name'));

    expect(setSort).toHaveBeenCalledWith({ field: 'name', direction: 'asc' });
    expect(document.activeElement).toBe(toggle());
  });

  it('closes when the focus leaves it', () => {
    renderSelect();
    fireEvent.click(toggle());

    fireEvent.focusOut(item('Default order'), { relatedTarget: document.body });

    expect(screen.queryByRole('menu')).toBeNull();
  });
});
