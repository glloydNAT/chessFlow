import { Copy, Download, FileUp, Sparkles, X } from 'lucide-react';
import { useState, type ChangeEvent } from 'react';
import { SAMPLE_PGNS } from '../data/samplePgns';

interface PgnLoaderModalProps {
  open: boolean;
  currentExportPgn: string;
  currentThreatCsv: string;
  onClose: () => void;
  onLoadPgnText: (rawText: string) => string | null;
}

export function PgnLoaderModal({
  open,
  currentExportPgn,
  currentThreatCsv,
  onClose,
  onLoadPgnText,
}: PgnLoaderModalProps) {
  const [pgnText, setPgnText] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  if (!open) return null;

  const handleLoad = (raw: string) => {
    const err = onLoadPgnText(raw);
    if (err) {
      setError(err);
    } else {
      setError(null);
      onClose();
    }
  };

  const handleFileChange = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const text = await file.text();
    setPgnText(text);
    handleLoad(text);
  };

  const handleCopyCurrent = async () => {
    try {
      await navigator.clipboard.writeText(currentExportPgn);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      // fallback ignore
    }
  };

  const handleDownloadThreatCsv = () => {
    const blob = new Blob([currentThreatCsv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'chessflow_threats.csv';
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal-card" onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <h2>Load or Export PGN</h2>
          <button type="button" className="icon-btn" onClick={onClose} aria-label="Close modal">
            <X size={18} />
          </button>
        </div>

        <div className="modal-section">
          <div className="modal-label-row">
            <Sparkles size={14} /> <span>Featured Sample Games</span>
          </div>
          <div className="sample-grid">
            {SAMPLE_PGNS.map((sample) => (
              <button
                key={sample.id}
                type="button"
                className="sample-card"
                onClick={() => handleLoad(sample.pgn)}
              >
                <strong>{sample.label}</strong>
                <span>{sample.subtitle}</span>
              </button>
            ))}
          </div>
        </div>

        <div className="modal-section">
          <label className="upload-dropzone">
            <FileUp size={18} />
            <span>Choose a `.pgn` file (single or multi-game supported)</span>
            <input type="file" accept=".pgn,.txt" onChange={handleFileChange} hidden />
          </label>
        </div>

        <div className="modal-section">
          <label className="field-label">
            Or paste PGN text
            <textarea
              className="pgn-textarea mono"
              rows={6}
              value={pgnText}
              onChange={(e) => setPgnText(e.target.value)}
              placeholder={'[Event "..."]\n1. e4 e5 2. Nf3 Nc6 ...'}
            />
          </label>
          {error && <div className="error-box">{error}</div>}
          <div className="modal-footer-actions">
            <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
              <button type="button" className="btn-secondary" onClick={handleCopyCurrent}>
                <Copy size={14} /> {copied ? 'Copied Current PGN!' : 'Copy Current PGN'}
              </button>
              <button type="button" className="btn-secondary" onClick={handleDownloadThreatCsv}>
                <Download size={14} /> Export Threat CSV
              </button>
            </div>
            <button
              type="button"
              className="btn-primary"
              disabled={!pgnText.trim()}
              onClick={() => handleLoad(pgnText)}
            >
              Load PGN
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
