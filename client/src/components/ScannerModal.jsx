import { useEffect, useRef, useState } from 'react';
import QrScanner from 'qr-scanner';
import Modal from './Modal.jsx';
import Button from './Button.jsx';
import Field from './form/Field.jsx';
import TextInput from './form/TextInput.jsx';
import { getInventoryBySerial } from '../api/inventory.js';
import { ApiError } from '../api/client.js';

// qr-scanner's onDecode callback fires on every camera frame that still
// contains the same code — a single physical scan otherwise triggers many
// resolve attempts. One decode of a given value is honored, then that exact
// value is ignored until it changes or this cooldown elapses.
const REDECODE_COOLDOWN_MS = 2500;

/**
 * Shared unit-lookup modal: camera QR scanning (serial-encoded) with an
 * always-visible manual serial field (also serves USB scanner guns, which
 * type the serial + Enter). Resolves a serial via GET /inventory/by-serial
 * and hands the full unit row to `onResolved`, which may be async and may
 * throw to reject the scan — the thrown message is shown inline and
 * scanning continues.
 *
 * Props: open, onClose, onResolved(unit) -> Promise<void>, title.
 */
export default function ScannerModal({ open, onClose, onResolved, title = 'Scan unit' }) {
  const videoRef = useRef(null);
  const scannerRef = useRef(null);
  const lastDecodedRef = useRef({ value: null, at: 0 });
  // Read from the QrScanner decode callback, which closes over the render
  // it was created in — a plain `resolving` state read there would always
  // see the stale value, so the in-flight guard lives in a ref instead.
  const resolvingRef = useRef(false);

  const [manualSerial, setManualSerial] = useState('');
  const [cameraAvailable, setCameraAvailable] = useState(true);
  const [cameraError, setCameraError] = useState('');
  const [resolving, setResolving] = useState(false);
  const [error, setError] = useState('');

  async function resolveSerial(rawSerial) {
    const serial = rawSerial.trim();
    if (!serial || resolvingRef.current) return;
    resolvingRef.current = true;
    setResolving(true);
    setError('');
    try {
      const unit = await getInventoryBySerial(serial);
      try {
        await onResolved?.(unit);
        setManualSerial('');
      } catch (rejectErr) {
        setError(rejectErr instanceof Error ? rejectErr.message : 'This unit could not be added.');
      }
    } catch (err) {
      if (err instanceof ApiError && err.status === 404) {
        setError(`No unit with serial "${serial}".`);
      } else if (err instanceof ApiError) {
        setError(err.message);
      } else {
        setError('Something went wrong. Please try again.');
      }
    } finally {
      resolvingRef.current = false;
      setResolving(false);
    }
  }

  function handleDecode(result) {
    const value = (typeof result === 'string' ? result : result?.data)?.trim();
    if (!value) return;
    const now = Date.now();
    const last = lastDecodedRef.current;
    if (value === last.value && now - last.at < REDECODE_COOLDOWN_MS) return;
    lastDecodedRef.current = { value, at: now };
    resolveSerial(value);
  }

  // Camera lifecycle: start fresh every time the modal opens, always
  // stop+destroy on close (this effect's cleanup) and on unmount (the
  // second effect below covers the case where `open` never flips false
  // first, e.g. the parent page itself unmounts).
  useEffect(() => {
    if (!open) return undefined;

    setError('');
    setCameraError('');
    setCameraAvailable(true);
    setManualSerial('');
    lastDecodedRef.current = { value: null, at: 0 };

    let cancelled = false;

    QrScanner.hasCamera()
      .then((hasCamera) => {
        if (cancelled) return;
        if (!hasCamera) {
          setCameraAvailable(false);
          return;
        }
        if (!videoRef.current) return;
        const scanner = new QrScanner(videoRef.current, handleDecode, {
          highlightScanRegion: true,
          highlightCodeOutline: true,
        });
        scannerRef.current = scanner;
        scanner.start().catch((err) => {
          if (cancelled) return;
          setCameraAvailable(false);
          setCameraError(err?.message || 'Camera access was denied.');
        });
      })
      .catch(() => {
        if (!cancelled) setCameraAvailable(false);
      });

    return () => {
      cancelled = true;
      scannerRef.current?.stop();
      scannerRef.current?.destroy();
      scannerRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  useEffect(
    () => () => {
      scannerRef.current?.stop();
      scannerRef.current?.destroy();
      scannerRef.current = null;
    },
    [],
  );

  function handleManualSubmit(event) {
    event.preventDefault();
    resolveSerial(manualSerial);
  }

  return (
    <Modal open={open} onClose={onClose} title={title}>
      <div className="flex flex-col gap-4">
        <div className="overflow-hidden rounded-md border border-gray-200 bg-gray-900">
          {cameraAvailable ? (
            <video ref={videoRef} className="aspect-square w-full object-cover" muted playsInline />
          ) : (
            <div className="flex aspect-square w-full flex-col items-center justify-center gap-2 px-6 text-center text-sm text-gray-300">
              <p>Camera unavailable.</p>
              <p className="text-xs text-gray-400">
                {cameraError || 'Grant camera access, or use the serial field below.'}
              </p>
            </div>
          )}
        </div>

        <form onSubmit={handleManualSubmit} className="flex flex-col gap-2">
          <Field label="Serial number">
            <TextInput
              autoFocus
              value={manualSerial}
              onChange={(e) => setManualSerial(e.target.value)}
              placeholder="e.g. SN-00123"
              disabled={resolving}
              aria-label="Serial number"
            />
          </Field>
          <p className="-mt-1 text-xs text-gray-500">
            Type a serial, or scan with a USB scanner gun, then press Enter.
          </p>
          <Button type="submit" variant="secondary" loading={resolving} disabled={!manualSerial.trim() || resolving}>
            Look up
          </Button>
        </form>

        {error && (
          <p role="alert" className="rounded-md bg-red-50 px-3 py-2 text-sm text-red-700 ring-1 ring-inset ring-red-600/20">
            {error}
          </p>
        )}
      </div>
    </Modal>
  );
}
