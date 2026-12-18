
export interface TemporalFieldProps {
  label: string; mode: 'date' | 'datetime'; value: string; onChange(value: string): void;
  disabled?: boolean; minimumDate?: Date; maximumDate?: Date;
  /** Interpret and display a datetime in this campus IANA zone. Date-only fields are civil dates. */
  timeZone?: string;
  /** Reviewed regional format for the displayed value. */
  locale?: string | null | undefined;
  /** Picker starting instant for an empty field, such as the selected world's clock. */
  initialDate?: Date;
  /** Planned times may be edited in whole minutes while an unchanged value keeps its full precision. */
  precision?: 'minute';
  /** Let a browser date input be cleared when the owning field is optional. */
  allowClear?: boolean;
  /** For evidence where an explicit offset may resolve a repeated campus clock time. */
  resolveRepeatedTimes?: boolean;
  /** Optional concise label inside a grouped native form. */
  rowLabel?: string;
  /** Optional soft-surface treatment for the browser control. */
  variant?: 'surface';
  /** Browser field focus reports active manual editing to the owning screen. */
  onEditingChange?(editing: boolean): void;
  /** Reports unresolved or invalid wall time, including repeated times, to optional-field owners. */
  onValidityChange?(valid: boolean): void;
  
}
