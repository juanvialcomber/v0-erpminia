'use client';

import { useEffect, useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { parseVoucherQrLink } from '@/lib/bodega/voucher-qr-link.mjs';

type DetectorInstance = {
  detect(source: HTMLVideoElement): Promise<Array<{ rawValue?: string }>>;
};
type DetectorCtor = new (options?: { formats?: string[] }) => DetectorInstance;

export function VoucherQrScanner({ onDetected }: { onDetected: (value: string) => void }) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const onDetectedRef = useRef(onDetected);
  onDetectedRef.current = onDetected;
  const [active, setActive] = useState(false);
  const [message, setMessage] = useState('');

  function stopCamera() {
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((track) => track.stop());
      streamRef.current = null;
    }
    if (videoRef.current) videoRef.current.srcObject = null;
    setActive(false);
  }

  useEffect(() => {
    if (!active) return undefined;
    let cancelled = false;
    let timer: ReturnType<typeof setInterval> | null = null;
    let localStream: MediaStream | null = null;

    async function start() {
      const Detector = (window as unknown as { BarcodeDetector?: DetectorCtor }).BarcodeDetector;
      if (!window.isSecureContext || !navigator.mediaDevices?.getUserMedia) {
        setMessage('La cámara dentro de MOTIL requiere HTTPS y un navegador con acceso a cámara. Puedes usar el lector de la cámara del teléfono o pegar el enlace.');
        setActive(false);
        return;
      }
      if (!Detector) {
        setMessage('Este navegador no lee QR directamente en la página. Usa la cámara del teléfono o pega el enlace del vale más abajo.');
        setActive(false);
        return;
      }
      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: { ideal: 'environment' } },
          audio: false,
        });
        if (cancelled) {
          stream.getTracks().forEach((track) => track.stop());
          return;
        }
        localStream = stream;
        streamRef.current = stream;
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          await videoRef.current.play().catch(() => undefined);
        }
        const detector = new Detector({ formats: ['qr_code'] });
        let reading = false;
        timer = setInterval(() => {
          const video = videoRef.current;
          if (reading || !video || video.readyState < 2) return;
          reading = true;
          detector.detect(video).then((codes) => {
            for (const code of codes) {
              const raw = code.rawValue || '';
              if (!raw) continue;
              const parsed = parseVoucherQrLink(raw, window.location.origin);
              if (parsed.ok) {
                stopCamera();
                onDetectedRef.current(raw);
                return;
              }
              setMessage('Ese código QR no corresponde al enlace de un vale MOTIL de esta dirección.');
            }
          }).catch(() => undefined).finally(() => {
            reading = false;
          });
        }, 450);
      } catch {
        localStream?.getTracks().forEach((track) => track.stop());
        stopCamera();
        setMessage('No se pudo abrir la cámara. Revisa el permiso del navegador o pega el enlace del vale.');
      }
    }

    void start();
    return () => {
      cancelled = true;
      if (timer) clearInterval(timer);
      if (localStream) localStream.getTracks().forEach((track) => track.stop());
      streamRef.current = null;
    };
  }, [active]);

  return (
    <div className="space-y-2">
      {!active ? (
        <Button type="button" variant="outline" onClick={() => { setMessage(''); setActive(true); }}>
          Escanear QR con la cámara
        </Button>
      ) : (
        <div className="space-y-2">
          <video ref={videoRef} muted playsInline className="max-h-64 w-full max-w-sm rounded-md border bg-black" aria-label="Vista de cámara para leer QR del vale" />
          <Button type="button" variant="outline" onClick={stopCamera}>Detener cámara</Button>
        </div>
      )}
      {message && <p role="status" className="text-xs text-amber-800">{message}</p>}
    </div>
  );
}
