import { useId, useState } from 'react';
import { Info } from 'lucide-react';

interface InfoTooltipProps {
  title: string;
  description: string;
  impactNote: string;
  panelOffsetClass?: string;
}

export function InfoTooltip({
  title,
  description,
  impactNote,
  panelOffsetClass = 'left-0',
}: InfoTooltipProps) {
  const [open, setOpen] = useState(false);
  const tooltipId = useId();

  return (
    <span
      className="relative inline-flex items-center"
      onMouseEnter={() => setOpen(true)}
      onMouseLeave={() => setOpen(false)}
    >
      <button
        type="button"
        aria-label={`Scientific info for ${title}`}
        aria-expanded={open}
        aria-describedby={open ? tooltipId : undefined}
        onClick={() => setOpen((prev) => !prev)}
        onFocus={() => setOpen(true)}
        onBlur={() => setOpen(false)}
        onKeyDown={(e) => {
          if (e.key === 'Escape') setOpen(false);
        }}
        className="inline-flex items-center justify-center rounded-full p-0.5 text-slate-400 hover:text-cyan-700 focus:outline-none focus-visible:ring-2 focus-visible:ring-cyan-600 transition-colors"
      >
        <Info className="w-3.5 h-3.5" aria-hidden="true" />
      </button>

      {open && (
        <div
          id={tooltipId}
          role="tooltip"
          className={`absolute ${panelOffsetClass} top-full mt-1.5 z-40 w-64 p-3 rounded-lg bg-slate-900 text-slate-100 shadow-lg border border-slate-700 text-[11px] leading-relaxed pointer-events-none`}
        >
          <div className="font-semibold text-white mb-1">{title}</div>
          <p className="text-slate-200">{description}</p>
          <p className="mt-1.5 pt-1.5 border-t border-slate-700/80 text-cyan-300 font-mono text-[10px] leading-snug">
            {impactNote}
          </p>
        </div>
      )}
    </span>
  );
}
