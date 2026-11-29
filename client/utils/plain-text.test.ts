import { describe, expect, it } from 'vitest';
import { toPlainText } from './plain-text';

describe('toPlainText', () => {
  it('keeps the words and the lines of a text with HTML, and no tag', () => {
    expect(toPlainText('<p>No <a href="https://example.org">commercial</a> gain.</p><div>Post this<br/>notice &amp; keep it.</div>')).toBe(
      'No commercial gain.\nPost this\nnotice & keep it.'
    );
  });

  it('leaves out what is a script or a style and not a word', () => {
    expect(toPlainText('<style>p { color: red }</style>Share<script>alert(1)</script><img src="x" onerror="alert(1)">')).toBe('Share');
  });
});
