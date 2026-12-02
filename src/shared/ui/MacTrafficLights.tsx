export interface MacTrafficLightsProps {
  closeLabel: string;
  onClose?: () => void;
  minimizeLabel?: string;
  onMinimize?: () => void;
  zoomLabel?: string;
  onZoom?: () => void;
}

export function MacTrafficLights({
  closeLabel,
  onClose,
  minimizeLabel,
  onMinimize,
  zoomLabel,
  onZoom,
}: MacTrafficLightsProps) {
  return (
    <div className="gg-mac-traffic">
      <button
        type="button"
        className="gg-traffic-dot is-close"
        aria-label={closeLabel}
        onClick={onClose}
      >
        <svg
          className="gg-traffic-glyph"
          data-traffic-glyph="close"
          viewBox="0 0 8 8"
          aria-hidden="true"
        >
          <path
            d="M1.75 1.75L6.25 6.25M6.25 1.75L1.75 6.25"
            stroke="currentColor"
            strokeWidth="1.4"
            strokeLinecap="round"
            fill="none"
          />
        </svg>
      </button>

      {minimizeLabel ? (
        <button
          type="button"
          className="gg-traffic-dot is-minimize"
          aria-label={minimizeLabel}
          onClick={onMinimize}
        >
          <svg
            className="gg-traffic-glyph"
            data-traffic-glyph="minimize"
            viewBox="0 0 8 8"
            aria-hidden="true"
          >
            <path
              d="M1.5 4H6.5"
              stroke="currentColor"
              strokeWidth="1.4"
              strokeLinecap="round"
              fill="none"
            />
          </svg>
        </button>
      ) : (
        <span className="gg-traffic-dot is-disabled" aria-hidden="true" />
      )}

      {zoomLabel ? (
        <button
          type="button"
          className="gg-traffic-dot is-zoom"
          aria-label={zoomLabel}
          onClick={onZoom}
        >
          <svg
            className="gg-traffic-glyph"
            data-traffic-glyph="zoom"
            viewBox="0 0 8 8"
            aria-hidden="true"
          >
            <path
              d="M1.6 4.7L4.7 1.6H1.6V4.7ZM6.4 3.3L3.3 6.4H6.4V3.3Z"
              fill="currentColor"
            />
          </svg>
        </button>
      ) : (
        <span className="gg-traffic-dot is-disabled" aria-hidden="true" />
      )}
    </div>
  );
}
