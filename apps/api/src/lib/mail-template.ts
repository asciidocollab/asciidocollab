import type { MailTemplate } from '@asciidocollab/infrastructure';

/**
 * Fills the address of the web app into the body of a mail.
 *
 * @param template - Subject and body, with `{frontendUrl}` where the address goes.
 * @param frontendUrl - The address of the web app.
 * @returns The mail with the address in every place.
 */
export function withFrontendUrl(template: MailTemplate, frontendUrl: string): MailTemplate {
  return { subject: template.subject, html: template.html.replaceAll('{frontendUrl}', frontendUrl) };
}
