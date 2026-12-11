'use client';

import React, { Suspense } from 'react';
import NotaryClient from './NotaryClient';
import { ListSkeleton } from '../_components/ui';

export default function Page() {
  return (
    <Suspense fallback={<ListSkeleton rows={5} label="Loading notary cases…" />}>
      <NotaryClient />
    </Suspense>
  );
}
