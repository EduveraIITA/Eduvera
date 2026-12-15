import { Field } from '../ui/components';
import { Disclosure } from '../ui/DomainControls';

export function RoomExamSetupFields({ examSeats, avNotes, disabled, onExamSeats, onAvNotes }: {
  examSeats: string;
  avNotes: string;
  disabled: boolean;
  onExamSeats(value: string): void;
  onAvNotes(value: string): void;
}) {
  return <Disclosure title="Exam seating and AV">
    <Field label="Exam seats" value={examSeats} placeholder="Uses general capacity if blank"
      maxLength={6} keyboardType="number-pad" editable={!disabled} onChangeText={onExamSeats} />
    <Field label="AV notes" value={avNotes} placeholder="Projector, audio or connection details"
      multiline maxLength={500} editable={!disabled} onChangeText={onAvNotes} />
  </Disclosure>;
}
