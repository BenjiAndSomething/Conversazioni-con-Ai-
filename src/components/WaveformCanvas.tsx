import { useEffect, useRef } from 'react';

interface WaveformCanvasProps {
  bars: number[];
  rms: number;
  status: 'idle' | 'listening' | 'speaking_user' | 'thinking' | 'speaking_ai';
}

export function WaveformCanvas({ bars, rms, status }: WaveformCanvasProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const stateRef = useRef({ bars, rms, status });
  stateRef.current = { bars, rms, status };

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    let rafId = 0;
    let phase = 0;
    const smoothBars = new Array<number>(36).fill(0.08);

    const draw = () => {
      const dpr = window.devicePixelRatio || 1;
      const width = canvas.clientWidth;
      const height = canvas.clientHeight;
      if (width > 0 && height > 0) {
        if (canvas.width !== Math.round(width * dpr) || canvas.height !== Math.round(height * dpr)) {
          canvas.width = Math.round(width * dpr);
          canvas.height = Math.round(height * dpr);
        }
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        ctx.clearRect(0, 0, width, height);

        const { bars: liveBars, rms: liveRms, status: currStatus } = stateRef.current;
        phase += currStatus === 'idle' ? 0.015 : 0.06;

        // Subtle acoustic baseline grid rule
        ctx.strokeStyle = 'rgba(17, 19, 24, 0.06)';
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(0, height / 2);
        ctx.lineTo(width, height / 2);
        ctx.stroke();

        const barCount = smoothBars.length;
        const gap = 5;
        const barWidth = Math.max(2, (width - gap * (barCount - 1)) / barCount);

        let barColor = '#94A3B8'; // standby neutral
        if (currStatus === 'speaking_ai') barColor = '#2563EB';
        else if (currStatus === 'speaking_user') barColor = '#15803D';
        else if (currStatus === 'thinking') barColor = '#4F46E5';
        else if (currStatus === 'listening') barColor = '#334155';

        ctx.fillStyle = barColor;

        for (let i = 0; i < barCount; i++) {
          const centerWeight = 1 - Math.abs((i / (barCount - 1)) * 2 - 1) * 0.55;
          let target = 0.07;

          if (currStatus === 'speaking_user' || (currStatus === 'listening' && liveRms > 0.01)) {
            const srcIdx = Math.floor((i / barCount) * liveBars.length);
            const raw = liveBars[srcIdx] ?? 0;
            target = Math.max(0.08, Math.min(0.95, (raw * 0.85 + liveRms * 2.4) * centerWeight));
          } else if (currStatus === 'speaking_ai') {
            target =
              (0.24 + 0.42 * Math.abs(Math.sin(phase * 1.4 + i * 0.42))) *
              centerWeight;
          } else if (currStatus === 'thinking') {
            target =
              (0.14 + 0.18 * Math.sin(phase * 1.8 - i * 0.35) ** 2) *
              centerWeight;
          } else if (currStatus === 'listening') {
            target =
              (0.08 + 0.06 * Math.abs(Math.sin(phase * 0.9 + i * 0.3))) *
              centerWeight;
          } else {
            target = 0.06 + 0.025 * Math.abs(Math.sin(phase + i * 0.25)) * centerWeight;
          }

          smoothBars[i] += (target - smoothBars[i]) * 0.22;
          const barHeight = Math.max(4, smoothBars[i] * (height - 16));
          const x = i * (barWidth + gap);
          const y = (height - barHeight) / 2;

          ctx.beginPath();
          ctx.roundRect(x, y, barWidth, barHeight, barWidth / 2);
          ctx.fill();
        }
      }

      rafId = requestAnimationFrame(draw);
    };

    rafId = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(rafId);
  }, []);

  return (
    <canvas
      ref={canvasRef}
      data-testid="acoustic-waveform"
      aria-label="Visualizzatore spettro vocale in tempo reale"
      className="h-24 w-full block"
    />
  );
}
