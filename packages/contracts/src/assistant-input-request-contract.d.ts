export type AssistantInputPurpose = 'read_parameters' | 'task_details';

type FieldBase = { id: string; label: string; required: boolean };
type Choice = { id: string; label: string };

export type AssistantInputField = FieldBase & (
  | { kind: 'text' | 'long_text'; min_length: number; max_length: number }
  | { kind: 'date' }
  | { kind: 'choice'; choices: Choice[] }
);

/** Presentation data for an admitted conversation checkpoint. Authority and source evidence stay on the server. */
export type AssistantInputRequest = {
  version: '2';
  thread_id: string;
  run_id: string;
  input_id: string;
  purpose: AssistantInputPurpose;
  definition: { capability: string; schema_id: string; schema_revision: number };
  title: string;
  expires_at: string;
  fields: AssistantInputField[];
};

export type AssistantInputSubmission = {
  version: '2';
  input_id: string;
  request_id: string;
  values: Record<string, string>;
};
