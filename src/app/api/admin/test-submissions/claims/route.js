import { NextResponse } from 'next/server';
import { Types } from 'mongoose';
import connectToDatabase from '../../../../lib/mongodb';
import { withAdmin } from '../../../../lib/adminAuth';
import TestSubmissionRun from '../../../../models/testSubmissionRun';
import {
  automationBaseUrl,
  automationHost,
  notifyUrlFor,
} from '../../../../lib/testSubmissions/config';
import { findTestClaims, TEST_CLAIMANT_NAME } from '../../../../lib/testSubmissions/sources';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * The John Doe claims a test can use, whether each is complete enough to
 * submit, and how its earlier tests went.
 */
export const GET = withAdmin(async (req) => {
  await connectToDatabase();
  const claims = await findTestClaims();

  const history = claims.length
    ? await TestSubmissionRun.aggregate([
        { $match: { 'source.case_id': { $in: claims.map((c) => new Types.ObjectId(c._id)) } } },
        { $sort: { createdAt: -1 } },
        {
          $group: {
            _id: '$source.case_id',
            runs: { $sum: 1 },
            passed: { $sum: { $cond: [{ $eq: ['$status', 'passed'] }, 1, 0] } },
            last_status: { $first: '$status' },
            last_at: { $first: '$createdAt' },
          },
        },
      ])
    : [];
  const byCase = new Map(history.map((h) => [String(h._id), h]));

  return NextResponse.json({
    data: claims.map((claim) => {
      const h = byCase.get(claim._id);
      return {
        ...claim,
        tests: h
          ? { runs: h.runs, passed: h.passed, last_status: h.last_status, last_at: h.last_at }
          : { runs: 0, passed: 0, last_status: null, last_at: null },
      };
    }),
    claimant_name: TEST_CLAIMANT_NAME,
    automation: {
      configured: !!automationBaseUrl(),
      host: automationHost(),
      notify_url: notifyUrlFor(req),
    },
  });
});
