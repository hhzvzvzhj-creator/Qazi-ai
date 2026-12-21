export type MediaPermissionKind = 'microphone' | 'camera';

export function isInsecureMediaContext(): boolean {
  return typeof window !== 'undefined' && window.isSecureContext === false;
}

export function formatMediaPermissionError(err: unknown, kind: MediaPermissionKind): string {
  const label = kind === 'camera' ? 'Camera' : 'Microphone';
  const lowerLabel = kind === 'camera' ? 'camera' : 'microphone';

  if (isInsecureMediaContext()) {
    return `${label} access requires a secure HTTPS connection. Please open the app via its HTTPS URL.`;
  }

  const name =
    err && typeof err === 'object' && 'name' in err
      ? String((err as { name?: unknown }).name || '')
      : '';

  if (name === 'NotAllowedError' || name === 'PermissionDeniedError' || name === 'SecurityError') {
    return `${label} permission was denied. Please allow ${lowerLabel} access in your browser or Android app Settings (Site settings / Permissions → ${label}) and try again.`;
  }

  if (name === 'NotFoundError' || name === 'DevicesNotFoundError') {
    return `No ${lowerLabel} device was found on this phone or computer.`;
  }

  if (name === 'NotReadableError' || name === 'TrackStartError') {
    return `Your ${lowerLabel} is currently in use by another app. Close the other app and try again.`;
  }

  if (name === 'OverconstrainedError') {
    return `Could not start the ${lowerLabel} with the requested settings. Please try again.`;
  }

  return `${label} permission is required to use this feature. Please allow ${lowerLabel} access and try again.`;
}

export async function requestCameraPermission(): Promise<
  { ok: true } | { ok: false; error: string; shouldFallbackToPicker?: boolean }
> {
  if (isInsecureMediaContext()) {
    return {
      ok: false,
      error: formatMediaPermissionError(null, 'camera'),
    };
  }

  if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
    return {
      ok: false,
      error: 'Live camera permission API is not available in this browser.',
      shouldFallbackToPicker: true,
    };
  }

  try {
    let stream: MediaStream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: { ideal: 'environment' } },
      });
    } catch (innerErr) {
      const innerName =
        innerErr && typeof innerErr === 'object' && 'name' in innerErr
          ? String((innerErr as { name?: unknown }).name || '')
          : '';
      // If facingMode constraint caused OverconstrainedError, retry with generic video: true
      if (innerName === 'OverconstrainedError') {
        stream = await navigator.mediaDevices.getUserMedia({ video: true });
      } else {
        throw innerErr;
      }
    }
    // Release hardware camera immediately so native camera capture input can open cleanly
    stream.getTracks().forEach((track) => track.stop());
    return { ok: true };
  } catch (err) {
    const name =
      err && typeof err === 'object' && 'name' in err
        ? String((err as { name?: unknown }).name || '')
        : '';
    if (name === 'NotFoundError' || name === 'DevicesNotFoundError') {
      return {
        ok: false,
        error: formatMediaPermissionError(err, 'camera'),
        shouldFallbackToPicker: true,
      };
    }
    return {
      ok: false,
      error: formatMediaPermissionError(err, 'camera'),
    };
  }
}
