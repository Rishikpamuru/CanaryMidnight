import type { ReactNode } from 'react';

/**
 * Warnings that sit directly above the field they are about.
 *
 * Placed at the point of entry on purpose: a privacy warning in a help page
 * that nobody reads protects nobody. The two things Canary genuinely cannot
 * undo for you - publishing self-identifying prose, and losing your secret -
 * both get one of these at the moment you are about to do them.
 */
export const PrivacyNotice = ({
  tone = 'info',
  title,
  children,
}: {
  tone?: 'info' | 'danger';
  title: string;
  children: ReactNode;
}) => (
  <div className={`notice notice-${tone}`}>
    <div className="notice-title">
      <span className={`accent-ring accent-ring-${tone}`} aria-hidden="true" />
      {title}
    </div>
    <div className="notice-body">{children}</div>
  </div>
);
