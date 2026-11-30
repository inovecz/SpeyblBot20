// Bot's own texts in Czech and English (SPBL-2302). Speybl AI answers come already localized from the backend.
const texts = {
  cs: {
    welcome:
      "👋 Vítejte ve Speyblu pro Microsoft Teams!\n\n" +
      "Budu vám sem posílat oznámení ze Speyblu a v tomto chatu se můžete na cokoli zeptat Speybl AI.\n\n" +
      "Aby AI věděla, kdo jste, propojte svůj účet: ve Speyblu otevřete profil → Nastavení → Microsoft 365. " +
      "Speybl AI odpovídá jen v tomto osobním chatu.\n\n" +
      "Napište **help** pro nápovědu. Speybl zatím nepoužíváte? Zaregistrujte se na [app.speybl.com](https://app.speybl.com). " +
      "Pomoc: [hello@speybl.com](mailto:hello@speybl.com).",
    help:
      "**Co umím**\n\n" +
      "- Posílám oznámení ze Speyblu (dokumenty, docházka, žádosti…).\n" +
      "- Odpovídám na dotazy ke Speyblu, např. „Kdo má zítra dovolenou?“.\n" +
      "- Připravím zápis (např. docházku) – provede se až po kliknutí na **Potvrdit**.\n\n" +
      "Odpovědi generuje AI a mohou obsahovat chyby. Účet propojíte ve Speyblu: profil → Nastavení → Microsoft 365.\n\n" +
      "Návod: [docs.speybl.com](https://docs.speybl.com/cs), kontakt: [hello@speybl.com](mailto:hello@speybl.com).",
    unavailable: "Teď vám nedokážu odpovědět. Zkuste to prosím za chvíli, případně se zeptejte přímo ve Speyblu.",
    confirm: "Potvrdit",
    reject: "Zamítnout",
    validUntil: "Platí do",
  },
  en: {
    welcome:
      "👋 Welcome to Speybl for Microsoft Teams!\n\n" +
      "I will send you notifications from Speybl, and you can ask Speybl AI anything right here in this chat.\n\n" +
      "So the AI knows who you are, link your account: in Speybl open your profile → Settings → Microsoft 365. " +
      "Speybl AI answers only in this personal chat.\n\n" +
      "Type **help** for help. Not using Speybl yet? Sign up at [app.speybl.com](https://app.speybl.com). " +
      "Support: [hello@speybl.com](mailto:hello@speybl.com).",
    help:
      "**What I can do**\n\n" +
      "- Send you notifications from Speybl (documents, attendance, requests…).\n" +
      "- Answer questions about your Speybl data, e.g. “Who is on vacation tomorrow?”.\n" +
      "- Prepare changes (e.g. attendance) – they are made only after you click **Confirm**.\n\n" +
      "Answers are AI-generated and may contain mistakes. Link your account in Speybl: profile → Settings → Microsoft 365.\n\n" +
      "Guide: [docs.speybl.com](https://docs.speybl.com/en), contact: [hello@speybl.com](mailto:hello@speybl.com).",
    unavailable: "I can't answer right now. Please try again in a moment, or ask directly in Speybl.",
    confirm: "Confirm",
    reject: "Reject",
    validUntil: "Valid until",
  },
};

export type Texts = typeof texts.cs;

// Czech for Czech and Slovak Teams clients, English for everyone else (Microsoft validates in English).
export const textsFor = (locale?: string): Texts => (/^(cs|sk)\b/i.test(locale ?? "") ? texts.cs : texts.en);
