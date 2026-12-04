'use client';

import React, { Suspense } from 'react';
import TestSubmissionsClient from './TestSubmissionsClient';
import { ListSkeleton } from '../_components/ui';

export default function Page() {
  return (
    <Suspense fallback={<ListSkeleton rows={5} label="Loading test submissions…" />}>
      <TestSubmissionsClient />
    </Suspense>
  );
}
