import type { ReactNode } from 'react';
import styles from './Badge.module.scss';

export type BadgeTone = 'accent' | 'neutral' | 'success' | 'warning' | 'danger' | 'info';

interface BadgeProps {
  tone?: BadgeTone;
  overlay?: boolean;
  children: ReactNode;
}

export function Badge({ tone = 'neutral', overlay = false, children }: BadgeProps) {
  const classes = [styles.badge, styles[tone], overlay ? styles.overlay : ''].filter(Boolean).join(' ');
  return <span className={classes}>{children}</span>;
}
