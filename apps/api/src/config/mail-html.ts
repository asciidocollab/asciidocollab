/** What one of our mails says. The texts are HTML and may hold placeholders such as `{token}` and `{frontendUrl}`. */
export interface MailContent {
  /** The line that mail programs show beside the subject. */
  readonly preview: string;
  /** The headline. */
  readonly title: string;
  /** Paragraphs above the button. */
  readonly paragraphs: readonly string[];
  /** The one thing to do, if there is one. */
  readonly action?: {
    /** The text on the button. */
    readonly label: string;
    /** Where the button leads; also shown in full for people who cannot use the button. */
    readonly url: string;
  };
  /** Smaller text below: what to do when the reader did not expect the mail. */
  readonly notes?: readonly string[];
}

const FONT = "font-family:Inter,-apple-system,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;";

/**
 * Dark colours, for the mail programs that support them. The light ones stand on the elements, because some mail
 * programs drop the style sheet.
 */
const DARK_STYLES = '@media (prefers-color-scheme:dark){'
  + '.page{background-color:#0d181b!important}'
  + '.card{background-color:#14252a!important;border-color:#2a4047!important}'
  + '.text,.brand{color:#e7eff1!important}'
  + '.muted{color:#9bb0b6!important}'
  + '.accent,.card a.link{color:#62bccb!important}'
  + '.line{border-color:#2a4047!important}'
  + '}';

function paragraph(html: string): string {
  return `<p class="text" style="margin:0 0 16px;font-size:16px;line-height:24px;color:#10252a;">${html}</p>`;
}

function note(html: string): string {
  return `<p class="muted" style="margin:0 0 8px;font-size:14px;line-height:21px;color:#586e75;">${html}</p>`;
}

function button({ label, url }: NonNullable<MailContent['action']>): string {
  return '<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin:24px 0;"><tr>'
    + '<td bgcolor="#1b7083" style="border-radius:8px;">'
    + `<a href="${url}" style="display:inline-block;padding:12px 24px;font-size:16px;line-height:24px;font-weight:600;color:#ffffff;text-decoration:none;">${label}</a>`
    + '</td></tr></table>';
}

/**
 * Lays out a mail: our name, a card with the message and its button, and where the mail comes from. It uses tables and
 * inline styles and loads nothing, because mail programs support little else and block pictures.
 *
 * @param content - What the mail says.
 * @returns A complete HTML document that still holds the placeholders of the content.
 */
export function mailHtml({ preview, title, paragraphs, action, notes = [] }: MailContent): string {
  const small = [
    ...(action
      ? [`The button does not work? Open this address: <a class="link" href="${action.url}" style="color:#1b7083;word-break:break-all;">${action.url}</a>`]
      : []),
    ...notes,
  ];

  return '<!DOCTYPE html><html lang="en"><head><meta charset="utf-8">'
    + '<meta name="viewport" content="width=device-width,initial-scale=1">'
    + '<meta name="color-scheme" content="light dark"><meta name="supported-color-schemes" content="light dark">'
    + `<title>${title}</title><style>${DARK_STYLES}</style></head>`
    + '<body class="page" style="margin:0;padding:0;background-color:#f3f7f8;">'
    + `<div style="display:none;max-height:0;overflow:hidden;">${preview}</div>`
    + '<table role="presentation" class="page" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="#f3f7f8"><tr>'
    + `<td align="center" style="padding:32px 16px;${FONT}">`
    + '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:560px;text-align:left;">'
    + '<tr><td class="brand" style="padding:0 4px 20px;font-size:20px;line-height:28px;font-weight:800;color:#10252a;">'
    + 'Asciido<span class="accent" style="color:#1b7083;">collab</span></td></tr>'
    + '<tr><td class="card" bgcolor="#ffffff" style="padding:32px;border:1px solid #d9e3e6;border-radius:12px;">'
    + `<h1 class="text" style="margin:0 0 16px;font-size:22px;line-height:30px;font-weight:700;color:#10252a;">${title}</h1>`
    + paragraphs.map((text) => paragraph(text)).join('')
    + (action ? button(action) : '')
    + (small.length > 0
      ? `<div class="line" style="margin-top:24px;padding-top:16px;border-top:1px solid #d9e3e6;">${small.map((text) => note(text)).join('')}</div>`
      : '')
    + '</td></tr>'
    + '<tr><td class="muted" style="padding:20px 4px 0;font-size:13px;line-height:20px;color:#586e75;">'
    + 'Sent by AsciiDoCollab at <a class="muted" href="{frontendUrl}" style="color:#586e75;">{frontendUrl}</a></td></tr>'
    + '</table></td></tr></table></body></html>';
}
