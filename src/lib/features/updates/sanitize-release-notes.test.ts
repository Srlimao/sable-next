// @vitest-environment happy-dom

import { describe, expect, test } from 'vitest';

import { sanitizeReleaseNotes } from './sanitize-release-notes.js';

describe('sanitizeReleaseNotes', () => {
  test('returns null for undefined, empty, or whitespace-only notes', () => {
    expect(sanitizeReleaseNotes(undefined)).toBeNull();
    expect(sanitizeReleaseNotes('')).toBeNull();
    expect(sanitizeReleaseNotes('   \n\t  ')).toBeNull();
  });

  test('preserves rich GitHub HTML and resolves relative links safely', () => {
    const html = `
      <h2>What's Changed</h2>
      <ul>
        <li>Fix updater flow in <a href="/Srlimao/sable-next/pull/42">#42</a></li>
        <li>External <a href="https://sable.moe/docs" onclick="evil()">docs</a></li>
      </ul>
      <pre><code>pnpm build</code></pre>
      <blockquote><p>Note</p></blockquote>
    `;
    const clean = sanitizeReleaseNotes(html);
    expect(clean).not.toBeNull();
    const doc = new DOMParser().parseFromString(clean ?? '', 'text/html');
    expect(doc.querySelector('h2')?.textContent).toBe("What's Changed");
    expect(doc.querySelectorAll('li')).toHaveLength(2);
    expect(doc.querySelector('pre code')?.textContent).toBe('pnpm build');
    expect(doc.querySelector('blockquote p')?.textContent).toBe('Note');

    const links = Array.from(doc.querySelectorAll('a'));
    expect(links[0]?.getAttribute('href')).toBe('https://github.com/Srlimao/sable-next/pull/42');
    expect(links[0]?.getAttribute('target')).toBe('_blank');
    expect(links[0]?.getAttribute('rel')).toBe('noopener noreferrer');
    expect(links[1]?.getAttribute('href')).toBe('https://sable.moe/docs');
    expect(links[1]?.hasAttribute('onclick')).toBe(false);
  });

  test('strips dangerous tags, images, event handlers, and unsafe link schemes', () => {
    const dirty = `
      <p onmouseover="alert(1)">Hello <script>alert(1)</script><style>body{}</style></p>
      <iframe src="https://evil.test"></iframe>
      <img src="x" onerror="alert(2)">
      <a href="javascript:alert(3)">bad link</a>
      <a href="data:text/html,<script>alert(4)</script>">data link</a>
    `;
    const clean = sanitizeReleaseNotes(dirty);
    expect(clean).not.toBeNull();
    expect(clean).not.toContain('<script');
    expect(clean).not.toContain('<style');
    expect(clean).not.toContain('<iframe');
    expect(clean).not.toContain('<img');
    expect(clean).not.toContain('onmouseover');
    expect(clean).not.toContain('onerror');
    expect(clean).not.toContain('javascript:');
    expect(clean).not.toContain('data:');
    expect(clean).toContain('bad link');
    expect(clean).toContain('data link');
  });

  test('drops empty GitHub heading anchors and unwraps g-emoji tags', () => {
    const html = `
      <h3><a class="anchor" href="#features"><svg aria-hidden="true"></svg></a><g-emoji>✨</g-emoji> Features</h3>
    `;
    const clean = sanitizeReleaseNotes(html);
    expect(clean).not.toBeNull();
    const doc = new DOMParser().parseFromString(clean ?? '', 'text/html');
    expect(doc.querySelector('a')).toBeNull();
    expect(doc.querySelector('svg')).toBeNull();
    expect(doc.querySelector('g-emoji')).toBeNull();
    expect(doc.querySelector('h3')?.textContent.trim()).toBe('✨ Features');
  });

  test('formats plain text paragraphs and escapes HTML entities', () => {
    const clean = sanitizeReleaseNotes('Line 1 & 2 < 3 "ok"\nLine 2\n\nSecond paragraph');
    expect(clean).toBe(
      '<p>Line 1 &amp; 2 &lt; 3 &quot;ok&quot;<br>Line 2</p><p>Second paragraph</p>'
    );
  });

  test('returns null if everything was stripped leaving no visible text', () => {
    expect(sanitizeReleaseNotes('<script>alert(1)</script><img src="x">')).toBeNull();
  });
});
