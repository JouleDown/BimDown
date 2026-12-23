import { FormDialog } from './ui/dialog';

interface ConfirmDialogProps {
  title: string;
  message: string;
  confirmLabel: string;
  onConfirm: () => void;
  onClose: () => void;
  /** Red confirm button for destructive actions. */
  danger?: boolean;
}

/** A yes/no question. Esc or a press on the backdrop cancels, Enter confirms. */
export default function ConfirmDialog({ title, message, confirmLabel, onConfirm, onClose, danger }: ConfirmDialogProps) {
  return <FormDialog alert title={title} hint={message} okLabel={confirmLabel} danger={danger} onSubmit={onConfirm} onClose={onClose} testId="confirm-dialog" />;
}
