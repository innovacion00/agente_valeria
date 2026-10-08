import { describe, it, expect } from 'vitest';
import type { gmail_v1 } from 'googleapis';
import { pickPendingMessage } from '../src/gmail/pending';

const MAILBOX = 'reservas@gehsuites.com';

function msg(id: string, from: string, labels: string[] = []): gmail_v1.Schema$Message {
  return { id, labelIds: labels, payload: { headers: [{ name: 'From', value: from }] } };
}
const customer = (id: string, labels: string[] = []) => msg(id, 'Cliente <c@gmail.com>', labels);
const ours = (id: string, labels: string[] = []) => msg(id, `Reservas GEH <${MAILBOX}>`, labels);

describe('pickPendingMessage', () => {
  it('picks the customer message when nobody replied (read or unread)', () => {
    expect(pickPendingMessage([customer('1', ['INBOX'])], MAILBOX)?.id).toBe('1');
    expect(pickPendingMessage([customer('1', ['INBOX', 'UNREAD'])], MAILBOX)?.id).toBe('1');
  });

  it('returns null when the last message is ours (already answered)', () => {
    expect(pickPendingMessage([customer('1'), ours('2', ['SENT'])], MAILBOX)).toBeNull();
  });

  it('picks the customer follow-up that came after our reply', () => {
    const thread = [customer('1'), ours('2', ['SENT']), customer('3')];
    expect(pickPendingMessage(thread, MAILBOX)?.id).toBe('3');
  });

  it('an unsent draft of ours does NOT count as a reply', () => {
    const thread = [customer('1'), ours('2', ['DRAFT'])];
    expect(pickPendingMessage(thread, MAILBOX)?.id).toBe('1');
  });

  it('a sent reply after a draft marks the thread as answered', () => {
    const thread = [customer('1'), ours('2', ['DRAFT']), ours('3', ['SENT'])];
    expect(pickPendingMessage(thread, MAILBOX)).toBeNull();
  });

  it('ignores trashed and spam messages', () => {
    expect(pickPendingMessage([customer('1'), customer('2', ['TRASH'])], MAILBOX)?.id).toBe('1');
    expect(pickPendingMessage([customer('1', ['SPAM'])], MAILBOX)).toBeNull();
  });

  it('only the LAST customer message is returned, not every earlier one', () => {
    const thread = [customer('1'), customer('2'), customer('3')];
    expect(pickPendingMessage(thread, MAILBOX)?.id).toBe('3');
  });

  it('matches our address case-insensitively and inside a display name', () => {
    const thread = [customer('1'), msg('2', `"GEH" <${MAILBOX.toUpperCase()}>`, ['SENT'])];
    expect(pickPendingMessage(thread, MAILBOX)).toBeNull();
  });

  it('returns null for an empty thread', () => {
    expect(pickPendingMessage([], MAILBOX)).toBeNull();
  });
});
