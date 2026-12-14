export type WhatsAppRecipient = {
  kind: 'phone' | 'bsuid';
  value: string;
};

export function parseWhatsAppRecipient(input: string): WhatsAppRecipient | null {
  const value = input.trim();
  if (/^[A-Z]{2}\.(?:ENT\.)?[A-Za-z0-9]{1,128}$/.test(value)) {
    return { kind: 'bsuid', value };
  }
  if (!/^\+?[\d\s()-]+$/.test(value)) return null;
  const phone = value.replace(/\D/g, '');
  return phone.length >= 8 ? { kind: 'phone', value: phone } : null;
}

export function whatsappRecipientFields(recipient: WhatsAppRecipient) {
  return recipient.kind === 'bsuid' ? { recipient: recipient.value } : { to: recipient.value };
}
