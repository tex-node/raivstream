'use client';

import { useState } from 'react';
import { PublishModal } from '@/components/media/PublishModal';
import { downloadFile } from '@/lib/downloadFile';
import { trpc } from '@/lib/trpc';

/** Download and Publish for one finished film. */
export function FilmActions({ projectId, outputId, versionId, assetUrl }: { projectId: string; outputId: string; versionId: string; assetUrl: string }) {
  const [open, setOpen] = useState(false);
  const [downloading, setDownloading] = useState(false);
  const utils = trpc.useUtils();
  const publish = trpc.creative.output.publish.useMutation();
  const approve = trpc.creative.approval.decide.useMutation({ onSuccess: () => utils.creative.approval.list.invalidate({ projectId }) });
  const approvals = trpc.creative.approval.list.useQuery({ projectId }, { enabled: open });

  /**
   * Only approved versions may be published. A film straight from production has never been offered for approval, so
   * publishing it is the creator's approval. An earlier decision (rejected, changes requested) is left to stand.
   */
  const undecided = approvals.isSuccess
    && !approvals.data.some((row) => row.versionId === versionId && row.kind === 'CREATIVE' && row.status !== 'PENDING');
  const buttonClass = 'flex-1 rounded-xl px-4 py-2.5 text-center text-sm font-bold';

  return (
    <div className="mt-3 flex gap-2">
      <button
        type="button"
        disabled={downloading}
        onClick={async () => { setDownloading(true); await downloadFile(assetUrl, 'raivstream-film.mp4'); setDownloading(false); }}
        className={`${buttonClass} bg-[rgba(233,233,237,0.1)] text-[var(--noc-t1)] disabled:opacity-60`}
      >
        {downloading ? 'Downloading…' : 'Download'}
      </button>
      <button
        type="button"
        disabled={publish.isSuccess}
        onClick={() => { publish.reset(); approve.reset(); setOpen(true); }}
        className={`${buttonClass} bg-[rgba(217,70,168,0.9)] text-white disabled:opacity-60`}
      >
        {publish.isSuccess ? 'Published' : 'Publish to Feed'}
      </button>
      <PublishModal
        open={open}
        defaultTitle="My film"
        pending={approvals.isLoading || approve.isPending || publish.isPending}
        error={(approvals.error ?? approve.error ?? publish.error)?.message}
        note={undecided ? 'Publishing also approves this version of your film.' : undefined}
        published={publish.isSuccess}
        onClose={() => setOpen(false)}
        onSubmit={(values) => {
          const submit = () => publish.mutate({ projectId, outputId, ...values });
          if (undecided) approve.mutate({ projectId, versionId, kind: 'CREATIVE', decision: 'approve' }, { onSuccess: submit });
          else submit();
        }}
      />
    </div>
  );
}
