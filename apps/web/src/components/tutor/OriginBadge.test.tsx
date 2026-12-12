import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import type { AnswerOrigin } from '@saha/shared';
import { OriginBadge } from './OriginBadge';

describe('OriginBadge', () => {
  it.each<[AnswerOrigin, string]>([
    ['local-model', 'Local model'],
    ['cached', 'Cached · offline'],
    ['cloud', 'Cloud · online'],
    ['demo', 'Demo'],
  ])('labels %s answers', (origin, label) => {
    render(<OriginBadge origin={origin} />);
    expect(screen.getByText(label)).toBeVisible();
  });
});
