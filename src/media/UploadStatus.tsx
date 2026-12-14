import { useUploads } from './UploadsProvider';

/** Header badge: quiet when idle, visible while photos are saving or stuck. */
export function UploadStatus() {
  const { summary } = useUploads();
  const active = summary.pending + summary.uploading;
  const stuck = summary.failed + summary.blocked;
  if (!summary.durable && (active || stuck)) {
    return (
      <span className="upload-badge upload-badge--stuck" role="status" aria-live="polite">
        Keep the app open until photos finish saving
      </span>
    );
  }
  if (!active && !stuck) return null;
  const text = stuck
    ? `${stuck} photo${stuck === 1 ? '' : 's'} waiting to save`
    : `Saving ${active} photo${active === 1 ? '' : 's'}…`;
  return (
    <span className={`upload-badge ${stuck ? 'upload-badge--stuck' : ''}`} role="status" aria-live="polite">
      {text}
    </span>
  );
}
