'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { ChevronRight, RefreshCcw, Stamp } from 'lucide-react';
import { adminFetch, buildQuery } from '../_lib/api';
import { formatDate, humanize, money, relativeTime } from '../_lib/format';
import { PageHeader } from '../_components/AdminShell';
import {
  Badge,
  Button,
  CaseLink,
  EmptyState,
  ErrorState,
  ListSkeleton,
  Mono,
  Pagination,
  Panel,
  Select,
  Toast,
} from '../_components/ui';
import { SearchBox } from '../_components/filters';
import { caseStatusLabel, caseStatusTone } from '../../lib/caseStatuses';

const ENVELOPE_TONES = {
  created: 'muted',
  sent: 'info',
  delivered: 'info',
  signed: 'info',
  completed: 'success',
  declined: 'danger',
  voided: 'danger',
};

const BUCKET_DOTS = {
  no_envelope: 'bg-[#B4B0AA]',
  waiting: 'bg-[#E0A030]',
  completed: 'bg-[#00785A]',
  cancelled: 'bg-[#E1261C]',
};

/**
 * Every claim of $1,000 or more, which must be signed in front of a remote
 * notary, and where its DocuSign envelope stands.
 */
export default function NotaryClient() {
  const [bucket, setBucket] = useState('');
  const [search, setSearch] = useState('');
  const [debounced, setDebounced] = useState('');
  const [page, setPage] = useState(1);
  const [limit, setLimit] = useState(25);

  const [result, setResult] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [refreshing, setRefreshing] = useState(false);
  const [toast, setToast] = useState(null);

  useEffect(() => {
    const timer = setTimeout(() => {
      setDebounced(search);
      setPage(1);
    }, 400);
    return () => clearTimeout(timer);
  }, [search]);

  const query = useMemo(
    () =>
      buildQuery({
        bucket: bucket || undefined,
        search: debounced,
        page,
        limit,
      }),
    [bucket, debounced, page, limit],
  );

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      setResult(await adminFetch(`/api/admin/notary${query}`));
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }, [query]);

  useEffect(() => {
    load();
  }, [load]);

  /** Ask DocuSign about the open envelopes, then reload the list. */
  const refreshStatuses = async () => {
    setRefreshing(true);
    try {
      const res = await adminFetch('/api/admin/notary', {
        method: 'POST',
        body: JSON.stringify({ action: 'refresh' }),
      });
      const failed = res?.failed?.length || 0;
      setToast({
        message: res.checked
          ? `Checked ${res.checked} envelope${res.checked === 1 ? '' : 's'} with DocuSign${
              failed ? ` · ${failed} could not be read` : ''
            }`
          : 'No open envelopes to check',
        type: failed ? 'warning' : 'success',
      });
      setTimeout(() => setToast(null), 4500);
      await load();
    } catch (err) {
      setToast({ message: err.message, type: 'error' });
    } finally {
      setRefreshing(false);
    }
  };

  const chips = [
    { key: '', label: 'All', count: result?.all_count },
    ...(result?.counts || []),
  ];

  return (
    <>
      <PageHeader
        title="Notary"
        description={`Claims of ${money(result?.threshold ?? 1000)} or more are signed in front of a remote notary (OneNotary)`}
        actions={
          <Button icon={RefreshCcw} loading={refreshing} onClick={refreshStatuses}>
            Refresh statuses
          </Button>
        }
      />

      {result && !result.notary_enabled && (
        <div className="mb-4 rounded-lg border border-[#F5C6C1] bg-[#FCE9E7] px-4 py-3 text-sm text-[#B11912]">
          Notary is not enabled on this server (DOCUSIGN_NOTARY_ENABLED is not
          true). Applicants with claims of {money(result.threshold)} or more cannot
          sign their agreement until it is.
        </div>
      )}

      <div className="flex flex-wrap gap-2 mb-4">
        {chips.map((chip) => {
          const active = bucket === chip.key;
          return (
            <button
              key={chip.key || 'all'}
              onClick={() => {
                setBucket(chip.key);
                setPage(1);
              }}
              className={`inline-flex items-center gap-2 px-3 py-1.5 rounded-lg border text-xs font-semibold transition-colors ${
                active
                  ? 'bg-[#E1261C] border-[#E1261C] text-white'
                  : 'bg-white border-[#E8E6E3] text-[#4A4A4A] hover:border-[#E1261C] hover:text-[#E1261C]'
              }`}
            >
              {chip.key && !active && (
                <span className={`w-1.5 h-1.5 rounded-full ${BUCKET_DOTS[chip.key]}`} />
              )}
              {chip.label}
              {chip.count !== undefined && chip.count !== null && (
                <span className={active ? 'text-white/80' : 'text-[#B4B0AA]'}>
                  {chip.count}
                </span>
              )}
            </button>
          );
        })}
      </div>

      <div className="flex flex-wrap items-center gap-2 mb-4">
        <SearchBox
          value={search}
          onChange={setSearch}
          placeholder="Search case number, applicant, email, envelope ID…"
        />
        <Select
          value={limit}
          onChange={(e) => {
            setLimit(Number(e.target.value));
            setPage(1);
          }}
          options={[
            { value: 25, label: '25 / page' },
            { value: 50, label: '50 / page' },
            { value: 100, label: '100 / page' },
          ]}
          className="w-32"
        />
      </div>

      <Panel bodyClassName="p-0">
        {loading && !result ? (
          <ListSkeleton rows={5} label="Loading notary cases…" />
        ) : error ? (
          <ErrorState message={error} onRetry={load} />
        ) : result.data.length === 0 ? (
          <EmptyState
            icon={Stamp}
            title="No notary cases"
            message={
              bucket || debounced
                ? 'No claims match these filters.'
                : `No claim has reached ${money(result.threshold)} yet.`
            }
          />
        ) : (
          <>
            <ul className="divide-y divide-[#F0EEEB]">
              {result.data.map((row) => (
                <li key={row._id} className="px-5 py-4 hover:bg-[#FDF8F7] transition-colors">
                  <div className="flex flex-col lg:flex-row lg:items-center gap-4">
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2 flex-wrap">
                        <CaseLink id={row._id}>{row.case_id}</CaseLink>
                        {row.envelope ? (
                          <Badge tone={ENVELOPE_TONES[row.envelope.status] || 'neutral'}>
                            Envelope: {humanize(row.envelope.status)}
                          </Badge>
                        ) : (
                          <Badge tone="muted">Not sent yet</Badge>
                        )}
                        {row.envelope && !row.envelope.notary_in_envelope && (
                          <Badge tone="warning">Sent without notary</Badge>
                        )}
                        {row.case_status && (
                          <Badge tone={caseStatusTone(row.case_status)}>
                            {caseStatusLabel(row.case_status) || row.case_status}
                          </Badge>
                        )}
                      </div>
                      <p className="text-xs text-[#888888] mt-1">
                        {row.applicant.name || 'Unknown applicant'}
                        {row.applicant.email ? ` · ${row.applicant.email}` : ''}
                      </p>
                      {row.envelope && (
                        <p className="text-[11px] text-[#B4B0AA] mt-1">
                          <Mono className="text-[11px]">{row.envelope.envelope_id}</Mono>
                          {row.envelope.sent_at && ` · sent ${formatDate(row.envelope.sent_at)}`}
                          {row.envelope.completed_at &&
                            ` · completed ${formatDate(row.envelope.completed_at)}`}
                          {row.envelope.status_checked_at &&
                            ` · checked ${relativeTime(row.envelope.status_checked_at)}`}
                        </p>
                      )}
                    </div>

                    <div className="flex items-center gap-6 shrink-0">
                      <div className="text-right">
                        <p className="text-sm font-semibold text-[#0A0A0A] tabular-nums">
                          {money(row.claim_total)}
                        </p>
                        <p className="text-[11px] text-[#B4B0AA]">
                          {row.property_count} propert
                          {row.property_count === 1 ? 'y' : 'ies'}
                        </p>
                      </div>
                      <div className="text-right">
                        <p className="text-[11px] text-[#B4B0AA]">Created</p>
                        <p className="text-xs text-[#4A4A4A]">{formatDate(row.created_at)}</p>
                      </div>
                      <Link
                        href={`/admin/cases/${row._id}`}
                        className="inline-flex items-center gap-1 px-3 py-2 rounded-lg bg-[#E1261C] text-white text-xs font-semibold hover:bg-[#B11912] transition-colors"
                      >
                        Open
                        <ChevronRight className="w-3.5 h-3.5" />
                      </Link>
                    </div>
                  </div>
                </li>
              ))}
            </ul>
            <Pagination
              page={result.page}
              totalPages={result.totalPages}
              total={result.total}
              limit={result.limit}
              onPageChange={setPage}
              label="notary cases"
            />
          </>
        )}
      </Panel>

      <Toast toast={toast} onDismiss={() => setToast(null)} />
    </>
  );
}
