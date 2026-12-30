import type convict from 'convict';

/** Authentication, session, password, rate-limit, email, and breach-check configuration. */
export interface AuthConfig {
  /** Session configuration. */
  session: {
    /** Secret for signing session cookies. */
    secret: string | null;
    /** Session inactivity timeout in milliseconds. */
    maxAge: number;
    /** Absolute maximum session lifetime in milliseconds. */
    absoluteMaxAge: number;
    /** Set the secure flag on session cookies. */
    secure: boolean;
    /** AES-256 key for session data encryption at rest. */
    encryptionKey: string;
    /** Cookie configuration. */
    cookie: {
      /** Set the HttpOnly flag on session cookies. */
      httpOnly: boolean;
      /** Set the SameSite attribute on session cookies. */
      sameSite: string;
      /** Save uninitialized sessions to the store. */
      saveUninitialized: boolean;
      /** Renew session on every request. */
      rolling: boolean;
    };
  };
  /** Password policy configuration. */
  password: {
    /** Minimum password length. */
    minLength: number;
    /** Require at least one uppercase letter. */
    requireUppercase: boolean;
    /** Require at least one lowercase letter. */
    requireLowercase: boolean;
    /** Require at least one digit. */
    requireDigits: boolean;
    /** Require at least one symbol. */
    requireSymbols: boolean;
    /** Number of previous passwords to remember. */
    historyDepth: number;
    /** Argon2id memory cost in KiB. */
    hashMemory: number;
    /** Argon2id time cost. */
    hashTime: number;
    /** Argon2id parallelism degree. */
    hashParallelism: number;
  };
  /** Login rate limiting configuration. */
  login: {
    /**
     * Maximum login attempts per IP per window. A signed-in session may enter as many wrong passwords per window before it
     * ends, and confirm the password as often.
     */
    rateLimitMax: number;
    /** Login rate limit window in milliseconds. */
    rateLimitWindow: number;
    /** Account lockout duration in milliseconds. */
    lockoutDuration: number;
  };
  /** Registration rate limiting configuration. */
  registration: {
    /** Maximum registrations per IP per window. */
    rateLimitMax: number;
    /** Registration rate limit window in milliseconds. */
    rateLimitWindow: number;
  };
  /** Password reset configuration. */
  passwordReset: {
    /** Password reset token expiration in milliseconds. */
    tokenExpiry: number;
    /** Number of random bytes for token generation. */
    tokenByteLength: number;
    /** Maximum reset requests per IP per window. */
    rateLimitMax: number;
    /** Maximum reset mails to one address per window, whoever asks. */
    addressRateLimitMax: number;
    /** Password reset rate limit window in milliseconds. */
    rateLimitWindow: number;
  };
  /** Profile update rate limiting configuration. */
  profileUpdate: {
    /** Maximum profile update requests per user per window. */
    rateLimitMax: number;
    /** Profile update rate limit window in milliseconds. */
    rateLimitWindow: number;
  };
  /** Password change rate limiting configuration. */
  passwordChange: {
    /** Maximum password change requests per IP per window. */
    rateLimitMax: number;
    /** Password change rate limit window in milliseconds. */
    rateLimitWindow: number;
  };
  /** Email confirmation rate limiting configuration. */
  emailConfirm: {
    /** Maximum email confirmation attempts per window, for each IP and for each link. */
    rateLimitMax: number;
    /** Email confirmation rate limit window in milliseconds. */
    rateLimitWindow: number;
  };
  /** Email change request rate limiting configuration. */
  emailChangeRequest: {
    /** Maximum email change requests per window: all of them for each IP, and those that send mail for each account. */
    rateLimitMax: number;
    /** Email change request rate limit window in milliseconds. */
    rateLimitWindow: number;
  };
  /** User search rate limiting configuration. */
  userSearch: {
    /** Maximum user search requests per IP per window. */
    rateLimitMax: number;
    /** User search rate limit window in milliseconds. */
    rateLimitWindow: number;
  };
  /** Breach check configuration. */
  breachCheck: {
    /** HIBP API base URL for password breach checking. */
    hibpApiUrl: string;
  };
  /** Email configuration. */
  email: {
    /** Whether email sending is enabled. */
    enabled: boolean;
    /** Email provider to use (smtp, sendgrid, ses, or console). */
    provider: string;
    /** SMTP server hostname. */
    smtpHost: string;
    /** SMTP server port. */
    smtpPort: number;
    /** SMTP authentication username. */
    smtpUser: string;
    /** SMTP authentication password. */
    smtpPassword: string;
    /** SendGrid API key. */
    sendgridApiKey: string;
    /** AWS SES region. */
    sesRegion: string;
    /** Sender email address shown in the From header. */
    from: string | null;
    /** Email templates configuration. */
    templates: {
      /** Password reset request email template. */
      resetRequest: { /** Email subject. */ subject: string; /** Email HTML body. */ html: string };
      /** Password changed notification email template. */
      passwordChanged: { /** Email subject. */ subject: string; /** Email HTML body. */ html: string };
      /** Email change request confirmation email template. */
      emailChangeRequest: { /** Email subject. */ subject: string; /** Email HTML body. */ html: string };
      /** Template for the notice to the old address when a change is asked for. */
      emailChangeNotice: { /** Email subject. */ subject: string; /** Email HTML body. */ html: string };
      /** Template for the notice to the old address once the change is confirmed. */
      emailChangedNotice: { /** Email subject. */ subject: string; /** Email HTML body. */ html: string };
    };
  };
  /** Invitation email and rate limiting configuration. */
  invitation: {
    /** Email subject for invitation messages. */
    subject: string;
    /** HTML template for invitation emails. */
    htmlTemplate: string;
    /** Maximum invitation requests per IP per window. */
    rateLimitMax: number;
    /** Invitation rate limit window in milliseconds. */
    rateLimitWindow: number;
  };
  /** Email verification configuration. */
  emailVerification: {
    /** Whether an account can be used only once its email address is verified. */
    required: boolean;
    /** Email subject for initial verification messages. */
    subject: string;
    /** HTML template for initial verification emails. */
    htmlTemplate: string;
    /** Email subject for resend verification messages. */
    resendSubject: string;
    /** HTML template for resend verification emails. */
    resendHtmlTemplate: string;
    /** Maximum resent verification mails to one address per window, whoever asks. */
    addressRateLimitMax: number;
    /** Maximum email verification requests per IP per window. */
    rateLimitMax: number;
    /** Email verification rate limit window in milliseconds. */
    rateLimitWindow: number;
  };
}

/** Convict schema fragment for the authentication, session, password, email, and breach-check domain. */
export const authSchema: convict.Schema<AuthConfig> = {
  session: {
    secret: {
      doc: 'Secret for signing session cookies. Must be set via environment variable.',
      format: 'required-string',
      default: null,
      nullable: true,
      sensitive: true,
      env: 'ASCIIDOCOLLAB_AUTH_SESSION_SECRET',
    },
    maxAge: {
      doc: 'Session inactivity timeout in milliseconds.',
      format: 'integer',
      default: 1_800_000,
      env: 'ASCIIDOCOLLAB_AUTH_SESSION_MAX_AGE',
    },
    absoluteMaxAge: {
      doc: 'Absolute maximum session lifetime in milliseconds.',
      format: 'integer',
      default: 86_400_000,
      env: 'ASCIIDOCOLLAB_AUTH_SESSION_ABSOLUTE_MAX_AGE',
    },
    secure: {
      doc: 'Set the secure flag on session cookies (requires HTTPS).',
      format: Boolean,
      default: true,
      env: 'ASCIIDOCOLLAB_AUTH_COOKIE_SECURE',
    },
    encryptionKey: {
      doc: 'AES-256 key for session data encryption at rest. Must be a base64-encoded 32-byte string (e.g. openssl rand -base64 32).',
      format: 'base64-32byte-key',
      default: '',
      sensitive: true,
      env: 'ASCIIDOCOLLAB_AUTH_SESSION_ENCRYPTION_KEY',
    },
    cookie: {
      httpOnly: {
        doc: 'Set the HttpOnly flag on session cookies.',
        format: Boolean,
        default: true,
      },
      sameSite: {
        doc: 'Set the SameSite attribute on session cookies.',
        format: ['strict', 'lax', 'none'],
        default: 'strict',
      },
      saveUninitialized: {
        doc: 'Save uninitialized sessions to the store.',
        format: Boolean,
        default: false,
      },
      rolling: {
        doc: 'Renew session on every request (sliding expiration).',
        format: Boolean,
        default: true,
      },
    },
  },
  password: {
    minLength: {
      doc: 'Minimum password length.',
      format: 'integer',
      default: 12,
      env: 'ASCIIDOCOLLAB_AUTH_PASSWORD_MIN_LENGTH',
    },
    requireUppercase: {
      doc: 'Require at least one uppercase letter in passwords.',
      format: Boolean,
      default: true,
      env: 'ASCIIDOCOLLAB_AUTH_PASSWORD_REQUIRE_UPPERCASE',
    },
    requireLowercase: {
      doc: 'Require at least one lowercase letter in passwords.',
      format: Boolean,
      default: true,
      env: 'ASCIIDOCOLLAB_AUTH_PASSWORD_REQUIRE_LOWERCASE',
    },
    requireDigits: {
      doc: 'Require at least one digit in passwords.',
      format: Boolean,
      default: true,
      env: 'ASCIIDOCOLLAB_AUTH_PASSWORD_REQUIRE_DIGITS',
    },
    requireSymbols: {
      doc: 'Require at least one symbol in passwords.',
      format: Boolean,
      default: true,
      env: 'ASCIIDOCOLLAB_AUTH_PASSWORD_REQUIRE_SYMBOLS',
    },
    historyDepth: {
      doc: 'Number of previous passwords to remember for reuse prevention.',
      format: 'integer',
      default: 5,
      env: 'ASCIIDOCOLLAB_AUTH_PASSWORD_HISTORY_DEPTH',
    },
    hashMemory: {
      doc: 'Argon2id memory cost in KiB.',
      format: 'integer',
      default: 65_536,
      env: 'ASCIIDOCOLLAB_AUTH_PASSWORD_HASH_MEMORY',
    },
    hashTime: {
      doc: 'Argon2id time cost (number of iterations).',
      format: 'integer',
      default: 3,
      env: 'ASCIIDOCOLLAB_AUTH_PASSWORD_HASH_TIME',
    },
    hashParallelism: {
      doc: 'Argon2id parallelism degree.',
      format: 'integer',
      default: 1,
      env: 'ASCIIDOCOLLAB_AUTH_PASSWORD_HASH_PARALLELISM',
    },
  },
  login: {
    rateLimitMax: {
      doc: 'Maximum login attempts per IP per window. Also the wrong passwords per window with which a signed-in session ends, and how often it may confirm the password.',
      format: 'positive-int',
      default: 5,
      env: 'ASCIIDOCOLLAB_AUTH_LOGIN_RATE_LIMIT_MAX',
    },
    rateLimitWindow: {
      doc: 'Login rate limit window in milliseconds.',
      format: 'positive-int',
      default: 900_000,
      env: 'ASCIIDOCOLLAB_AUTH_LOGIN_RATE_LIMIT_WINDOW',
    },
    lockoutDuration: {
      doc: 'Account lockout duration in milliseconds.',
      format: 'integer',
      default: 900_000,
      env: 'ASCIIDOCOLLAB_AUTH_LOGIN_LOCKOUT_DURATION',
    },
  },
  registration: {
    rateLimitMax: {
      doc: 'Maximum registrations per IP per window.',
      format: 'integer',
      default: 3,
      env: 'ASCIIDOCOLLAB_AUTH_REGISTRATION_RATE_LIMIT_MAX',
    },
    rateLimitWindow: {
      doc: 'Registration rate limit window in milliseconds.',
      format: 'integer',
      default: 3_600_000,
      env: 'ASCIIDOCOLLAB_AUTH_REGISTRATION_RATE_LIMIT_WINDOW',
    },
  },
  passwordReset: {
    tokenExpiry: {
      doc: 'Password reset token expiration in milliseconds.',
      format: 'integer',
      default: 3_600_000,
      env: 'ASCIIDOCOLLAB_AUTH_PASSWORD_RESET_TOKEN_EXPIRY',
    },
    tokenByteLength: {
      doc: 'Number of random bytes for password reset token generation.',
      format: 'integer',
      default: 32,
    },
    rateLimitMax: {
      doc: 'Maximum password reset requests per IP per window.',
      format: 'integer',
      default: 3,
      env: 'ASCIIDOCOLLAB_AUTH_PASSWORD_RESET_RATE_LIMIT_MAX',
    },
    addressRateLimitMax: {
      doc: 'Maximum password reset mails to one address per window, whoever asks for them.',
      format: 'positive-int',
      default: 5,
      env: 'ASCIIDOCOLLAB_AUTH_PASSWORD_RESET_ADDRESS_RATE_LIMIT_MAX',
    },
    rateLimitWindow: {
      doc: 'Password reset rate limit window in milliseconds.',
      format: 'integer',
      default: 3_600_000,
      env: 'ASCIIDOCOLLAB_AUTH_PASSWORD_RESET_RATE_LIMIT_WINDOW',
    },
  },
  profileUpdate: {
    rateLimitMax: {
      doc: 'Maximum profile update requests per user per window.',
      format: 'integer',
      default: 10,
      env: 'ASCIIDOCOLLAB_AUTH_PROFILE_UPDATE_RATE_LIMIT_MAX',
    },
    rateLimitWindow: {
      doc: 'Profile update rate limit window in milliseconds.',
      format: 'integer',
      default: 900_000,
      env: 'ASCIIDOCOLLAB_AUTH_PROFILE_UPDATE_RATE_LIMIT_WINDOW',
    },
  },
  passwordChange: {
    rateLimitMax: {
      doc: 'Maximum password change requests per IP per window.',
      format: 'integer',
      default: 5,
      env: 'ASCIIDOCOLLAB_AUTH_PASSWORD_CHANGE_RATE_LIMIT_MAX',
    },
    rateLimitWindow: {
      doc: 'Password change rate limit window in milliseconds.',
      format: 'integer',
      default: 900_000,
      env: 'ASCIIDOCOLLAB_AUTH_PASSWORD_CHANGE_RATE_LIMIT_WINDOW',
    },
  },
  emailConfirm: {
    rateLimitMax: {
      doc: 'Maximum email confirmation attempts per window, for each IP and for each link.',
      format: 'integer',
      default: 10,
      env: 'ASCIIDOCOLLAB_AUTH_EMAIL_CONFIRM_RATE_LIMIT_MAX',
    },
    rateLimitWindow: {
      doc: 'Email confirmation rate limit window in milliseconds.',
      format: 'integer',
      default: 3_600_000,
      env: 'ASCIIDOCOLLAB_AUTH_EMAIL_CONFIRM_RATE_LIMIT_WINDOW',
    },
  },
  emailChangeRequest: {
    rateLimitMax: {
      doc: 'Maximum email change requests per window: all of them for each IP, and those that send mail for each account.',
      format: 'positive-int',
      default: 5,
      env: 'ASCIIDOCOLLAB_AUTH_EMAIL_CHANGE_REQUEST_RATE_LIMIT_MAX',
    },
    rateLimitWindow: {
      doc: 'Email change request rate limit window in milliseconds.',
      format: 'positive-int',
      default: 3_600_000,
      env: 'ASCIIDOCOLLAB_AUTH_EMAIL_CHANGE_REQUEST_RATE_LIMIT_WINDOW',
    },
  },
  userSearch: {
    rateLimitMax: {
      doc: 'Maximum user search requests per IP per window.',
      format: 'integer',
      default: 30,
      env: 'ASCIIDOCOLLAB_AUTH_USER_SEARCH_RATE_LIMIT_MAX',
    },
    rateLimitWindow: {
      doc: 'User search rate limit window in milliseconds.',
      format: 'integer',
      default: 60_000,
      env: 'ASCIIDOCOLLAB_AUTH_USER_SEARCH_RATE_LIMIT_WINDOW',
    },
  },
  breachCheck: {
    hibpApiUrl: {
      doc: 'HIBP API base URL for password breach checking.',
      format: String,
      default: 'https://api.pwnedpasswords.com/range',
    },
  },
  invitation: {
    subject: {
      doc: 'Subject line for user invitation emails.',
      format: String,
      default: '[ASCIIDOCOLLAB] You have been invited',
      env: 'ASCIIDOCOLLAB_AUTH_INVITATION_SUBJECT',
    },
    htmlTemplate: {
      doc: 'HTML body for invitation email. Use {token} and {invitedBy} placeholders.',
      format: String,
      default: '<p>You have been invited by {invitedBy}. <a href="{frontendUrl}/accept-invite?token={token}">Click here to accept.</a></p>',
      env: 'ASCIIDOCOLLAB_AUTH_INVITATION_HTML_TEMPLATE',
    },
    rateLimitMax: {
      doc: 'Maximum invitation sends per IP per window.',
      format: 'integer',
      default: 10,
      env: 'ASCIIDOCOLLAB_AUTH_INVITATION_RATE_LIMIT_MAX',
    },
    rateLimitWindow: {
      doc: 'Invitation rate limit window in milliseconds.',
      format: 'integer',
      default: 3_600_000,
      env: 'ASCIIDOCOLLAB_AUTH_INVITATION_RATE_LIMIT_WINDOW',
    },
  },
  emailVerification: {
    required: {
      doc: 'Require a verified email address to use an account. When off, anybody can register with an address that is not theirs.',
      format: Boolean,
      default: true,
      env: 'ASCIIDOCOLLAB_AUTH_EMAIL_VERIFICATION_REQUIRED',
    },
    subject: {
      doc: 'Subject line for email verification emails.',
      format: String,
      default: '[ASCIIDOCOLLAB] Verify your email address',
      env: 'ASCIIDOCOLLAB_AUTH_EMAIL_VERIFICATION_SUBJECT',
    },
    htmlTemplate: {
      doc: 'HTML body for email verification. Use {token} placeholder. The page behind the link asks for the password.',
      format: String,
      default: '<p><a href="{frontendUrl}/verify-email?token={token}">Confirm your email address</a> with the password you chose when you registered.</p><p>You did not register? Then you can ignore this email.</p>',
      env: 'ASCIIDOCOLLAB_AUTH_EMAIL_VERIFICATION_HTML_TEMPLATE',
    },
    resendSubject: {
      doc: 'Subject line for resend verification emails.',
      format: String,
      default: '[ASCIIDOCOLLAB] Resend: Verify your email address',
      env: 'ASCIIDOCOLLAB_AUTH_EMAIL_VERIFICATION_RESEND_SUBJECT',
    },
    resendHtmlTemplate: {
      doc: 'HTML body for resend verification email. Use {token} placeholder. The page behind the link asks for the password.',
      format: String,
      default: '<p><a href="{frontendUrl}/verify-email?token={token}">Confirm your email address</a> with the password you chose when you registered.</p><p>You did not register? Then you can ignore this email.</p>',
      env: 'ASCIIDOCOLLAB_AUTH_EMAIL_VERIFICATION_RESEND_HTML_TEMPLATE',
    },
    rateLimitMax: {
      doc: 'Maximum resend verification requests per IP per window.',
      format: 'integer',
      default: 5,
      env: 'ASCIIDOCOLLAB_AUTH_EMAIL_VERIFICATION_RATE_LIMIT_MAX',
    },
    addressRateLimitMax: {
      doc: 'Maximum resent verification mails to one address per window, whoever asks for them.',
      format: 'positive-int',
      default: 5,
      env: 'ASCIIDOCOLLAB_AUTH_EMAIL_VERIFICATION_ADDRESS_RATE_LIMIT_MAX',
    },
    rateLimitWindow: {
      doc: 'Resend verification rate limit window in milliseconds.',
      format: 'integer',
      default: 3_600_000,
      env: 'ASCIIDOCOLLAB_AUTH_EMAIL_VERIFICATION_RATE_LIMIT_WINDOW',
    },
  },
  email: {
    enabled: {
      doc: 'Enable or disable email sending. When disabled, no emails are sent but breach checks still run.',
      format: Boolean,
      default: true,
      env: 'ASCIIDOCOLLAB_AUTH_EMAIL_ENABLED',
    },
    provider: {
      doc: 'Email provider type (smtp, sendgrid, ses).',
      format: ['smtp', 'sendgrid', 'ses'],
      default: 'smtp',
      env: 'ASCIIDOCOLLAB_AUTH_EMAIL_PROVIDER',
    },
    smtpHost: {
      doc: 'SMTP server host.',
      format: String,
      default: '',
      env: 'ASCIIDOCOLLAB_AUTH_SMTP_HOST',
    },
    smtpPort: {
      doc: 'SMTP server port.',
      format: 'integer',
      default: 587,
      env: 'ASCIIDOCOLLAB_AUTH_SMTP_PORT',
    },
    smtpUser: {
      doc: 'SMTP authentication user.',
      format: String,
      default: '',
      env: 'ASCIIDOCOLLAB_AUTH_SMTP_USER',
    },
    smtpPassword: {
      doc: 'SMTP authentication password.',
      format: String,
      default: '',
      sensitive: true,
      env: 'ASCIIDOCOLLAB_AUTH_SMTP_PASSWORD',
    },
    sendgridApiKey: {
      doc: 'SendGrid API key.',
      format: String,
      default: '',
      sensitive: true,
      env: 'ASCIIDOCOLLAB_AUTH_SENDGRID_API_KEY',
    },
    sesRegion: {
      doc: 'AWS SES region.',
      format: String,
      default: '',
      env: 'ASCIIDOCOLLAB_AUTH_SES_REGION',
    },
    from: {
      doc: 'From address for transactional emails.',
      format: 'required-string',
      default: null,
      nullable: true,
      env: 'ASCIIDOCOLLAB_AUTH_EMAIL_FROM',
    },
    templates: {
      resetRequest: {
        subject: {
          doc: 'Subject line for password reset request email.',
          format: String,
          default: '[ASCIIDOCOLLAB] Password Reset Request',
        },
        html: {
          doc: 'HTML body for password reset request email. Use {token} and {frontendUrl} placeholders.',
          format: String,
          default: '<p>Click <a href="{frontendUrl}/reset-password?token={token}">here</a> to reset your password.</p>',
        },
      },
      passwordChanged: {
        subject: {
          doc: 'Subject line for password changed notification email.',
          format: String,
          default: '[ASCIIDOCOLLAB] Password Changed',
        },
        html: {
          doc: 'HTML body for password changed notification email.',
          format: String,
          default: '<p>Your password has been changed. If you did not make this change, please contact support immediately.</p>',
        },
      },
      emailChangeRequest: {
        subject: {
          doc: 'Subject line for email change confirmation email.',
          format: String,
          default: '[ASCIIDOCOLLAB] Confirm your email address change',
        },
        html: {
          doc: 'HTML body for email change confirmation email. Use {token} and {frontendUrl} placeholders. The page behind the link asks for the password.',
          format: String,
          default: '<p><a href="{frontendUrl}/email-confirm?token={token}">Confirm your new email address</a> with the password of your account.</p><p>You did not ask for this? Then you can ignore this email.</p>',
        },
      },
      emailChangeNotice: {
        subject: {
          doc: 'Subject line for the notice to the old address when an email change is asked for.',
          format: String,
          default: '[ASCIIDOCOLLAB] Somebody asked to change your email address',
          env: 'ASCIIDOCOLLAB_AUTH_EMAIL_CHANGE_NOTICE_SUBJECT',
        },
        html: {
          doc: 'HTML body for the notice to the old address when an email change is asked for. Use {frontendUrl} placeholder. It cannot name the new address.',
          format: String,
          default: '<p>Somebody who is signed in to your account and knows its password asked to change its email address. The change takes effect once it is confirmed from the new address.</p><p>Was it you? Then there is nothing to do here.</p><p>It was not you? <a href="{frontendUrl}/forgot-password">Reset your password</a> now. This cancels the change and signs everybody out of your account.</p>',
          env: 'ASCIIDOCOLLAB_AUTH_EMAIL_CHANGE_NOTICE_HTML_TEMPLATE',
        },
      },
      emailChangedNotice: {
        subject: {
          doc: 'Subject line for the notice to the old address once an email change is confirmed.',
          format: String,
          default: '[ASCIIDOCOLLAB] The email address of your account was changed',
          env: 'ASCIIDOCOLLAB_AUTH_EMAIL_CHANGED_NOTICE_SUBJECT',
        },
        html: {
          doc: 'HTML body for the notice to the old address once an email change is confirmed. Use {frontendUrl} placeholder.',
          format: String,
          default: '<p>Your account now has another email address. This one no longer works for signing in or for resetting the password.</p><p>Was it you? Then there is nothing to do here.</p><p>It was not you? Contact the administrator of {frontendUrl} now. A password reset cannot help you any more.</p>',
          env: 'ASCIIDOCOLLAB_AUTH_EMAIL_CHANGED_NOTICE_HTML_TEMPLATE',
        },
      },
    },
  },
};
