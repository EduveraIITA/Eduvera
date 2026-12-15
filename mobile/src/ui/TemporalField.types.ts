
export interface TemporalFieldProps {
  label: string; mode: 'date' | 'datetime'; value: string; onChange(value: string): void;
  disabled?: boolean; minimumDate?: Date; maximumDate?: Date;
  /** Interpret and display a datetime in this campus IANA zone. Date-only fields are civil dates. */
  timeZone?: string;
  /** Starting instant for an empty campus date/time field, such as a selected world’s clock. */
  initialDate?: Date;
  /** Planned times may be edited in whole minutes while an unchanged value keeps its full precision. */
  precision?: 'minute';
  /** For evidence where an explicit offset may resolve a repeated campus clock time. */
  resolveRepeatedTimes?: boolean;
  /** Optional concise label inside a grouped native form. */
  rowLabel?: string;
  /** Browser field focus reports active manual editing to the owning screen. */
  onEditingChange?(editing: boolean): void;
  
}
