'use client';

import React, { Suspense, use } from 'react';
import TestJobClient from './TestJobClient';
import { DetailSkeleton } from '../../_components/ui';

export default function Page({ params }) {
  const { id } = use(params);
  return (
    <Suspense fallback={<DetailSkeleton label="Loading test job…" />}>
      <TestJobClient jobId={id} />
    </Suspense>
  );
}
