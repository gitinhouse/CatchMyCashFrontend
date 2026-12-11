'use client';

import React from 'react';
import Link from 'next/link';
import {
  AlertCircle,
  ArrowRight,
  CheckCircle,
  Clock,
  Mail,
  Stamp,
  Upload,
  Video,
  XCircle,
} from 'lucide-react';
import {
  caseStatusLabel,
  caseStatusTone,
  claimantStatusMessage,
} from '../lib/caseStatuses';
import { NOTARY_THRESHOLD_LABEL } from '../lib/notary';
import { SUPPORT_EMAIL } from '../lib/site';

// Tailwind needs complete class strings, so tone -> classes is mapped here.
const TONE_CHIP = {
  success: 'bg-[#E6F7F1] text-[#00785A] border-[#B7E7D8]',
  danger: 'bg-[#FCE9E7] text-[#B11912] border-[#F5C6C1]',
  warning: 'bg-[#FFF4E0] text-[#9A6400] border-[#F3DFB4]',
  info: 'bg-[#EAF1FC] text-[#1B4F9C] border-[#C6D8F2]',
  neutral: 'bg-[#F0EEEB] text-[#4A4A4A] border-[#E0DDD8]',
};

const TONE_DOT = {
  success: 'bg-[#00785A]',
  danger: 'bg-[#B11912]',
  warning: 'bg-[#E0A030]',
  info: 'bg-[#1B4F9C]',
  neutral: 'bg-[#B4B0AA]',
};

const chipClass = (status) => TONE_CHIP[caseStatusTone(status)] || TONE_CHIP.neutral;
const dotClass = (status) => TONE_DOT[caseStatusTone(status)] || TONE_DOT.neutral;

function formatWhen(value, withTime = true) {
  if (!value) return '';
  return new Date(value).toLocaleString('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    ...(withTime ? { hour: 'numeric', minute: '2-digit' } : {}),
  });
}

/**
 * What the claimant has to do next, for the statuses where the claim is
 * waiting on them. Each says what is needed and gives the one button that
 * gets it done.
 */
const ACTIONS = {
  documents_requested: {
    title: 'Upload the documents we asked for',
    button: 'Upload documents',
    icon: Upload,
  },
  documents_rejected: {
    title: 'Upload replacement documents',
    button: 'Upload documents',
    icon: Upload,
  },
  additional_information_required: {
    title: 'We need more information from you',
    button: 'Review your claim',
    icon: ArrowRight,
  },
  action_required: {
    title: 'Action is required on your claim',
    button: 'Review your claim',
    icon: ArrowRight,
  },
};

/** Where the notarised signing stands, from the envelope status. */
function notaryStage(envelope) {
  const status = envelope?.status || null;
  if (status === 'completed') return 'done';
  if (status === 'voided' || status === 'declined') return 'cancelled';
  if (status) return 'session';
  return 'agreement';
}

/**
 * The "What you need to do" box. Renders nothing when the claim is not
 * waiting on the claimant.
 */
export function ActionNeededBox({ caseData, notaryRequired }) {
  const status = caseData?.case_status || null;
  const action = ACTIONS[status];
  const documentsUrl = `/?step=documents&case_id=${caseData?._id || ''}`;

  // A notary session the claimant has been invited to but not finished also
  // waits on them, whatever the workflow status says.
  const notaryWaiting =
    notaryRequired && notaryStage(caseData?.agreement_envelope) === 'session';
  const notaryCancelled =
    notaryRequired && notaryStage(caseData?.agreement_envelope) === 'cancelled';

  if (!action && !notaryWaiting && !notaryCancelled) return null;

  return (
    <div className="mb-6 rounded-xl border-2 border-[#E1261C] bg-white shadow-md overflow-hidden">
      <div className="flex items-center gap-2 bg-[#E1261C] px-5 py-3 text-white">
        <AlertCircle className="h-5 w-5 shrink-0" />
        <h3 className="font-bold font-['Fraunces'] text-lg">What you need to do</h3>
      </div>

      <div className="divide-y divide-[#F0EEEB]">
        {action && (
          <div className="p-5">
            <p className="font-semibold text-[#0A0A0A]">{action.title}</p>
            {claimantStatusMessage(status) && (
              <p className="text-sm text-[#4A4A4A] mt-1">{claimantStatusMessage(status)}</p>
            )}
            {caseData?.case_status_note && (
              <div className="mt-3 rounded-lg border-l-4 border-[#E1261C] bg-[#FCF7F6] px-4 py-3">
                <p className="text-[11px] font-semibold uppercase tracking-wide text-[#888888] mb-1">
                  Note from our team
                </p>
                <p className="text-sm text-[#0A0A0A] whitespace-pre-wrap break-words">
                  {caseData.case_status_note}
                </p>
              </div>
            )}
            <Link
              href={documentsUrl}
              className="mt-4 inline-flex items-center gap-2 rounded-lg bg-[#E1261C] px-5 py-2.5 text-sm font-semibold text-white shadow-sm hover:bg-[#B11912] transition-colors"
            >
              <action.icon className="h-4 w-4" />
              {action.button}
            </Link>
          </div>
        )}

        {notaryWaiting && (
          <div className="p-5">
            <p className="font-semibold text-[#0A0A0A]">Join your online notary session</p>
            <p className="text-sm text-[#4A4A4A] mt-1">
              Our notary partner, OneNotary, has emailed you a link to a short video
              session where you sign your agreement in front of a notary. Look for an
              email from OneNotary or DocuSign, and check your spam folder if you do
              not see it.
            </p>
            <p className="text-xs text-[#888888] mt-2">
              Have a government-issued photo ID and a device with a camera ready.
            </p>
          </div>
        )}

        {notaryCancelled && (
          <div className="p-5">
            <p className="font-semibold text-[#0A0A0A]">Sign your agreement again</p>
            <p className="text-sm text-[#4A4A4A] mt-1">
              Your previous notary signing was cancelled. Open your documents and sign
              the agreement again to receive a new notary session link.
            </p>
            <Link
              href={documentsUrl}
              className="mt-4 inline-flex items-center gap-2 rounded-lg bg-[#E1261C] px-5 py-2.5 text-sm font-semibold text-white shadow-sm hover:bg-[#B11912] transition-colors"
            >
              <ArrowRight className="h-4 w-4" />
              Go to documents
            </Link>
          </div>
        )}
      </div>

      <p className="border-t border-[#F0EEEB] px-5 py-3 text-xs text-[#888888]">
        Questions? Email{' '}
        <a href={`mailto:${SUPPORT_EMAIL}`} className="font-semibold text-[#E1261C] hover:underline">
          {SUPPORT_EMAIL}
        </a>
      </p>
    </div>
  );
}

/**
 * Every status change on the claim, newest first, as a connected timeline
 * with dates, what each status means, and the team's note.
 */
export function StatusTimeline({ caseData }) {
  const history = Array.isArray(caseData?.status_history) ? caseData.status_history : [];
  const current = caseData?.case_status || null;

  return (
    <div className="bg-white border border-[#E8E6E3] rounded-xl p-6 mb-8 shadow-md relative overflow-hidden">
      <div className="absolute top-0 left-0 w-full h-1 bg-gradient-to-r from-[#E1261C] to-[#B11912]"></div>
      <h3 className="text-lg font-bold text-[#0A0A0A] mb-1 font-['Fraunces']">
        Status <span className="text-[#E1261C] italic font-normal">History</span>
      </h3>
      <p className="text-sm text-[#888888] mb-6">
        Every update from our team on your claim, newest first.
      </p>

      {history.length === 0 ? (
        <div className="flex items-center gap-3 rounded-lg bg-[#F7F5F2] px-4 py-4 text-sm text-[#4A4A4A]">
          <Clock className="h-5 w-5 text-[#888888] shrink-0" />
          Our team has not posted an update yet. You will see every change here,
          and we will email you when something important happens.
        </div>
      ) : (
        <ol className="relative">
          {history.map((h, index) => {
            const isLatest = index === 0;
            const label = caseStatusLabel(h.status) || h.status;
            const meaning = isLatest ? claimantStatusMessage(h.status) : null;
            const isLast = index === history.length - 1;
            return (
              <li key={h._id || index} className="relative flex gap-4 pb-6 last:pb-0">
                {!isLast && (
                  <span
                    aria-hidden="true"
                    className="absolute left-[11px] top-6 bottom-0 w-0.5 bg-[#E8E6E3]"
                  />
                )}
                <span
                  className={`relative z-10 mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-full ring-4 ring-white ${
                    isLatest ? dotClass(h.status) : 'bg-[#D4D4D4]'
                  }`}
                >
                  {isLatest && h.status === current ? (
                    <span className="h-2 w-2 rounded-full bg-white" />
                  ) : (
                    <CheckCircle className="h-4 w-4 text-white" />
                  )}
                </span>

                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span
                      className={`px-2.5 py-0.5 rounded-full text-xs font-semibold border ${chipClass(h.status)}`}
                    >
                      {label}
                    </span>
                    {isLatest && (
                      <span className="text-[11px] font-semibold uppercase tracking-wide text-[#E1261C]">
                        Current
                      </span>
                    )}
                    <span className="text-xs text-[#888888]">{formatWhen(h.createdAt)}</span>
                  </div>
                  {meaning && <p className="text-sm text-[#4A4A4A] mt-1.5">{meaning}</p>}
                  {h.note && (
                    <p className="mt-2 rounded-lg bg-[#F7F5F2] px-3 py-2 text-sm text-[#0A0A0A] whitespace-pre-wrap break-words">
                      {h.note}
                    </p>
                  )}
                </div>
              </li>
            );
          })}
        </ol>
      )}
    </div>
  );
}

/**
 * The three steps of a notarised signing, for claims at or over the notary
 * threshold. Renders nothing for other claims.
 */
export function NotaryProgress({ caseData, notaryRequired }) {
  if (!notaryRequired) return null;

  const envelope = caseData?.agreement_envelope || null;
  const stage = notaryStage(envelope);

  const steps = [
    {
      key: 'agreement',
      title: 'Sign your agreement',
      text: 'Open your documents and click Sign on the agreement. This starts your notary session.',
      icon: Stamp,
    },
    {
      key: 'session',
      title: 'Join the video session',
      text: 'OneNotary emails you a link. You show your photo ID and sign in front of a notary online — it takes about 10 minutes.',
      icon: Video,
    },
    {
      key: 'done',
      title: 'Agreement notarised',
      text: 'The notary seals your agreement and we continue with your claim.',
      icon: CheckCircle,
    },
  ];

  const order = ['agreement', 'session', 'done'];
  const currentIndex = stage === 'cancelled' ? 0 : order.indexOf(stage);

  return (
    <div className="bg-white border border-[#E8E6E3] rounded-xl p-6 mb-8 shadow-md relative overflow-hidden">
      <div className="absolute top-0 left-0 w-full h-1 bg-gradient-to-r from-[#E1261C] to-[#B11912]"></div>
      <div className="flex items-center gap-3 mb-1">
        <div className="w-10 h-10 bg-[#FCE9E7] rounded-full flex items-center justify-center shrink-0">
          <Stamp className="h-5 w-5 text-[#E1261C]" />
        </div>
        <h3 className="text-lg font-bold text-[#0A0A0A] font-['Fraunces']">
          Notarised <span className="text-[#E1261C] italic font-normal">Signing</span>
        </h3>
      </div>
      <p className="text-sm text-[#888888] mb-5">
        Claims of {NOTARY_THRESHOLD_LABEL} or more need your agreement signed in front of
        a notary. It is done online — no office visit needed.
      </p>

      {stage === 'cancelled' && (
        <div className="mb-4 flex items-start gap-2 rounded-lg bg-[#FCE9E7] px-4 py-3 text-sm text-[#B11912]">
          <XCircle className="h-4 w-4 mt-0.5 shrink-0" />
          Your previous notary signing was cancelled. Sign the agreement again to get a
          new session link.
        </div>
      )}

      <ol className="grid gap-3 sm:grid-cols-3">
        {steps.map((step, index) => {
          const done = index < currentIndex || stage === 'done';
          const active = !done && index === currentIndex;
          const Icon = done ? CheckCircle : step.icon;
          return (
            <li
              key={step.key}
              className={`rounded-xl border p-4 ${
                done
                  ? 'border-[#B7E7D8] bg-[#E6F7F1]'
                  : active
                    ? 'border-[#E1261C] bg-[#FCF7F6]'
                    : 'border-[#E8E6E3] bg-white'
              }`}
            >
              <div className="flex items-center gap-2">
                <Icon
                  className={`h-5 w-5 ${
                    done ? 'text-[#00785A]' : active ? 'text-[#E1261C]' : 'text-[#B4B0AA]'
                  }`}
                />
                <span className="text-[11px] font-semibold uppercase tracking-wide text-[#888888]">
                  Step {index + 1}
                </span>
                {active && (
                  <span className="ml-auto text-[11px] font-semibold text-[#E1261C]">Now</span>
                )}
              </div>
              <p
                className={`mt-2 font-semibold ${
                  done || active ? 'text-[#0A0A0A]' : 'text-[#888888]'
                }`}
              >
                {step.title}
              </p>
              <p className="text-xs text-[#4A4A4A] mt-1">{step.text}</p>
            </li>
          );
        })}
      </ol>

      {stage === 'session' && (
        <p className="mt-4 flex items-center gap-2 text-xs text-[#888888]">
          <Mail className="h-4 w-4 shrink-0" />
          Invitation sent{envelope?.sent_at ? ` ${formatWhen(envelope.sent_at, false)}` : ''}.
          Check your inbox and spam folder for the OneNotary email.
        </p>
      )}
      {stage === 'done' && envelope?.completed_at && (
        <p className="mt-4 text-xs text-[#00785A]">
          Notarised on {formatWhen(envelope.completed_at, false)}.
        </p>
      )}
    </div>
  );
}
