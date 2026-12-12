import { useRef, type ChangeEvent } from 'react';
import UploadFileRounded from '@mui/icons-material/UploadFileRounded';
import { M3Button } from './M3Button';

export interface M3FilePickerProps {
  id: string;
  label: string;
  accept?: string;
  hint?: string;
  fileName?: string | null;
  errorInvalid?: boolean;
  ariaDescribedBy?: string;
  onFileSelect: (file: File | null) => void;
}

/**
 * Custom accessible Material 3 file upload control: preserves native <input type="file">
 * accessibility & drag-drop semantics while replacing default browser file chrome cleanly.
 */
export function M3FilePicker({
  id,
  label,
  accept,
  hint,
  fileName,
  errorInvalid,
  ariaDescribedBy,
  onFileSelect,
}: M3FilePickerProps) {
  const inputRef = useRef<HTMLInputElement>(null);

  const handleChange = (e: ChangeEvent<HTMLInputElement>) => {
    onFileSelect(e.target.files?.[0] ?? null);
  };

  return (
    <div className="field">
      <label htmlFor={id}>{label}</label>
      {hint && (
        <p className="field__hint" id={`${id}-hint`}>
          {hint}
        </p>
      )}
      <div className="m3-file-picker">
        <input
          ref={inputRef}
          id={id}
          type="file"
          accept={accept}
          className="m3-file-picker__native"
          aria-describedby={ariaDescribedBy || (hint ? `${id}-hint` : undefined)}
          aria-invalid={errorInvalid ? true : undefined}
          onChange={handleChange}
        />
        <M3Button
          variant="tonal"
          startIcon={<UploadFileRounded fontSize="small" aria-hidden="true" />}
          onClick={() => {
            inputRef.current?.click();
          }}
        >
          {fileName ? 'Change document' : 'Choose PDF, DOCX or image'}
        </M3Button>
        <span className="m3-file-picker__name" role="status">
          {fileName ? `Chosen: ${fileName}` : 'No file selected yet'}
        </span>
      </div>
    </div>
  );
}
