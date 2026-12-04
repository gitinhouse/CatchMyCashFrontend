'use client';

import React from 'react';
import {
  Activity,
  AlertTriangle,
  Ban,
  CheckCircle2,
  CircleDashed,
  Clock,
  Hourglass,
  Send,
  XCircle,
} from 'lucide-react';
import { Badge } from '../_components/ui';

/**
 * Pieces shared by the test-submission list and job pages: status wording,
 * the results bar and its legend, stat tiles and time formatting.
 */

export const RUN_STATUS = {
  queued: { label: 'Queued', tone: 'muted', icon: CircleDashed },
  sending: { label: 'Sending', tone: 'info', icon: Send },
  awaiting: { label: 'Awaiting report', tone: 'info', icon: Hourglass },
  processing: { label: 'In progress', tone: 'info', icon: Activity },
  passed: { label: 'Passed', tone: 'success', icon: CheckCircle2 },
  partial: { label: 'Partly passed', tone: 'warning', icon: AlertTriangle },
  failed: { label: 'Failed', tone: 'danger', icon: XCircle },
  error: { label: 'No answer', tone: 'danger', icon: AlertTriangle },
  timed_out: { label: 'Timed out', tone: 'warning', icon: Clock },
  cancelled: { label: 'Cancelled', tone: 'muted', icon: Ban },
};

export const JOB_STATUS = {
  queued: { label: 'Queued', tone: 'muted', icon: CircleDashed },
  running: { label: 'Sending', tone: 'info', icon: Send },
  paused: { label: 'Paused', tone: 'warning', icon: AlertTriangle },
  waiting: { label: 'Awaiting reports', tone: 'info', icon: Hourglass },
  completed: { label: 'Completed', tone: 'neutral', icon: CheckCircle2 },
  cancelled: { label: 'Cancelled', tone: 'muted', icon: Ban },
};

export const OPEN_JOB_STATUSES = ['queued', 'running', 'paused', 'waiting'];

export function RunStatusBadge({ status }) {
  const meta = RUN_STATUS[status] || { label: status, tone: 'neutral' };
  return (
    <Badge tone={meta.tone} icon={meta.icon}>
      {meta.label}
    </Badge>
  );
}

export function JobStatusBadge({ status }) {
  const meta = JOB_STATUS[status] || { label: status, tone: 'neutral' };
  return (
    <Badge tone={meta.tone} icon={meta.icon}>
      {meta.label}
    </Badge>
  );
}

/**
 * The parts one job's runs split into, in bar and legend order. The colours
 * are status colours (good → serious, then the in-flight blue and the track
 * grey); the order keeps every touching pair distinguishable with colour
 * blindness. Amber and orange sit below 3:1 on white, so the bar always comes
 * with its legend, a hover label per part, and the figures in text nearby.
 */
export const RESULT_PARTS = [
  { key: 'passed', label: 'Passed', color: '#00A67A', count: (c) => c.passed },
  { key: 'partial', label: 'Partly passed', color: '#E0A030', count: (c) => c.partial },
  { key: 'failed', label: 'Failed', color: '#B11912', count: (c) => c.failed },
  { key: 'no_result', label: 'No result', color: '#F18A59', count: (c) => c.error + c.timed_out },
  {
    key: 'in_progress',
    label: 'In progress',
    color: '#257DE0',
    count: (c) => c.sending + c.awaiting + c.processing,
  },
  { key: 'not_sent', label: 'Not sent', color: '#E8E6E3', count: (c) => c.queued + c.cancelled },
];

const share = (part, total) => (total > 0 ? Math.round((part / total) * 100) : 0);

export function resultSummary(counts) {
  const total = counts?.total || 0;
  return RESULT_PARTS.map((part) => ({ ...part, value: part.count(counts || {}) || 0 }))
    .filter((part) => part.value > 0)
    .map((part) => `${part.label}: ${part.value} of ${total} (${share(part.value, total)}%)`)
    .join(', ');
}

/** A thin segmented bar: one job's runs, by outcome. No text on the bar. */
export function ResultBar({ counts, height = 8, className = '' }) {
  const total = counts?.total || 0;
  const parts = RESULT_PARTS.map((part) => ({ ...part, value: part.count(counts || {}) || 0 })).filter(
    (part) => part.value > 0,
  );

  return (
    <div
      role="img"
      aria-label={total ? `Results: ${resultSummary(counts)}` : 'No submissions yet'}
      // The 2px gaps show the surface between parts; the grey track only
      // shows when there is nothing to draw.
      className={`flex w-full gap-[2px] overflow-hidden rounded-full ${
        parts.length ? '' : 'bg-[#F0EEEB]'
      } ${className}`}
      style={{ height }}
    >
      {parts.map((part) => (
        <span
          key={part.key}
          title={`${part.label}: ${part.value} of ${total} (${share(part.value, total)}%)`}
          className="h-full"
          style={{ flexGrow: part.value, flexBasis: 0, background: part.color }}
        />
      ))}
    </div>
  );
}

export function ResultLegend({ className = '' }) {
  return (
    <ul className={`flex flex-wrap gap-x-4 gap-y-1.5 text-[11px] text-[#4A4A4A] ${className}`}>
      {RESULT_PARTS.map((part) => (
        <li key={part.key} className="inline-flex items-center gap-1.5">
          <span
            aria-hidden="true"
            className="inline-block h-2.5 w-2.5 rounded-sm"
            style={{
              background: part.color,
              boxShadow: part.key === 'not_sent' ? 'inset 0 0 0 1px #D4D4D4' : undefined,
            }}
          />
          {part.label}
        </li>
      ))}
    </ul>
  );
}

/** A headline figure with its label; meaning is carried by the label and icon, not colour. */
export function StatTile({ label, value, hint, icon: Icon, iconClassName = 'text-[#888888]' }) {
  return (
    <div className="bg-white border border-[#E8E6E3] rounded-xl px-4 py-3 shadow-sm min-w-0">
      <p className="flex items-center gap-1.5 text-xs font-medium text-[#4A4A4A]">
        {Icon && <Icon aria-hidden="true" className={`w-3.5 h-3.5 shrink-0 ${iconClassName}`} />}
        <span className="truncate">{label}</span>
      </p>
      <p className="text-2xl font-semibold text-[#0A0A0A] mt-1 leading-tight">{value}</p>
      {hint && <p className="text-[11px] leading-snug text-[#888888] mt-0.5 line-clamp-2">{hint}</p>}
    </div>
  );
}

export function formatDuration(ms) {
  if (ms === null || ms === undefined || !Number.isFinite(ms)) return '—';
  if (ms < 1000) return 'under 1 s';
  const seconds = Math.round(ms / 1000);
  if (seconds < 60) return `${seconds} s`;
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes} min ${String(seconds % 60).padStart(2, '0')} s`;
  return `${Math.floor(minutes / 60)} h ${String(minutes % 60).padStart(2, '0')} min`;
}

export function percent(rate) {
  return rate === null || rate === undefined ? '—' : `${Math.round(rate * 100)}%`;
}

/** "12 passed · 2 failed · 1 no result" — the figures the bar shows, in words. */
export function countsInWords(counts) {
  if (!counts?.total) return 'Nothing sent yet';
  return RESULT_PARTS.map((part) => ({ label: part.label.toLowerCase(), value: part.count(counts) || 0 }))
    .filter((part) => part.value > 0)
    .map((part) => `${part.value} ${part.label}`)
    .join(' · ');
}
