const CHANNELS: Record<string, string> = {
  web: "Qui",
  telegram: "Telegram",
  whatsapp: "WhatsApp",
  email: "Email",
  cronjob: "Programmato",
  desktop: "Mac",
  "voice-echo": "Echo",
  "voice-live": "Voce",
};

export function channelName(channel: string): string {
  return CHANNELS[channel] ?? channel.charAt(0).toUpperCase() + channel.slice(1);
}
