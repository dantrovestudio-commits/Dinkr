import heroPhoto from "./assets/hero-court.jpg";

export type TeamId = "A" | "B";

export interface Player {
  id: string;
  name: string;
  handle: string;
  rating: number;
  color: string;
  wins: number;
  losses: number;
  streak: number;
  trend: number;
  form: ("W" | "L")[];
  you?: boolean;
}

export interface MatchConfig {
  format: "singles" | "doubles";
  teamAName: string;
  teamBName: string;
  playersA: string[];
  playersB: string[];
  court: string;
  target: number;
  winBy2: boolean;
  firstServer: TeamId;
}

export interface GameResult {
  a: number;
  b: number;
  winner: TeamId;
}

export interface RecordedMatch extends GameResult {
  id: string;
  opponent: string;
  opponentShort: string;
  meta: string;
  detail: string;
  dateLabel: string;
  gamesLabel: string;
  completed: boolean;
  color: string;
}

export interface GameEvent {
  id: string;
  title: string;
  court: string;
  day: string; // e.g. FRI
  date: number;
  month: string;
  time: string;
  level: string;
  category: "Competitive" | "Social" | "Beginner Friendly" | "Tournament";
  spotsTotal: number;
  spotsTaken: number;
  price: string;
  players: Player[];
  host: string;
}

export interface LiveGamePreset {
  id: string;
  title: string;
  court: string;
  watchers: number;
  elapsedLabel: string;
  config: MatchConfig;
  startScore: { a: number; b: number };
}

export const YOU: Player = {
  id: "you",
  name: "Alex Rivera",
  handle: "@alexdinks",
  rating: 4.25,
  color: "#7fb800",
  wins: 86,
  losses: 42,
  streak: 4,
  trend: 2,
  form: ["W", "W", "L", "W", "W"],
  you: true,
};

export const PLAYERS: Player[] = [
  { id: "maya", name: "Maya Chen", handle: "@mayadinks", rating: 4.85, color: "#ff6b4a", wins: 112, losses: 31, streak: 7, trend: 3, form: ["W", "W", "W", "W", "W"] },
  { id: "kenji", name: "Kenji Tanaka", handle: "@kenjit", rating: 4.7, color: "#4aa8ff", wins: 98, losses: 38, streak: 2, trend: 1, form: ["W", "L", "W", "W", "L"] },
  { id: "sofia", name: "Sofia Reyes", handle: "@sofiar", rating: 4.62, color: "#b15cff", wins: 91, losses: 40, streak: 1, trend: -1, form: ["L", "W", "W", "L", "W"] },
  { id: "jordan", name: "Jordan Park", handle: "@jpark", rating: 4.5, color: "#ffb020", wins: 88, losses: 44, streak: 3, trend: 2, form: ["W", "W", "L", "W", "W"] },
  { id: "diego", name: "Diego Alvarez", handle: "@diegoa", rating: 4.38, color: "#12b5a5", wins: 79, losses: 41, streak: 0, trend: -2, form: ["L", "L", "W", "L", "W"] },
  { id: "priya", name: "Priya Nair", handle: "@priyapb", rating: 4.31, color: "#ff4a8d", wins: 84, losses: 45, streak: 5, trend: 4, form: ["W", "W", "W", "L", "W"] },
  YOU,
  { id: "sam", name: "Sam Whitfield", handle: "@samwhit", rating: 4.18, color: "#5a6bff", wins: 71, losses: 43, streak: -1, trend: 0, form: ["L", "W", "L", "W", "L"] },
  { id: "lena", name: "Lena Fischer", handle: "@lenaf", rating: 4.05, color: "#e64f2e", wins: 66, losses: 42, streak: 2, trend: 1, form: ["W", "L", "W", "L", "W"] },
  { id: "omar", name: "Omar Haddad", handle: "@omarh", rating: 3.92, color: "#2a9d8f", wins: 58, losses: 47, streak: -3, trend: -3, form: ["L", "L", "L", "W", "L"] },
];

export const initials = (name: string) =>
  name
    .split(" ")
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0]?.toUpperCase())
    .join("");

export const playerColor = (name: string): string => {
  const p = PLAYERS.find((x) => x.name.toLowerCase() === name.trim().toLowerCase());
  if (p) return p.color;
  const palette = ["#7fb800", "#ff6b4a", "#4aa8ff", "#b15cff", "#ffb020", "#12b5a5", "#ff4a8d", "#5a6bff"];
  let h = 0;
  for (const c of name) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  return palette[h % palette.length];
};

export const COURTS = [
  "Riverside Courts · Court 3",
  "Riverside Courts · Court 1",
  "Sunset Park Courts · Court 2",
  "Downtown Rec Center · Court 1",
  "Lakeside Club · Show Court",
];

export const SEED_HISTORY: RecordedMatch[] = [
  {
    id: "h1", opponent: "Maya Chen & Kenji Tanaka", opponentShort: "Chen / Tanaka", meta: "Doubles · Riverside C3",
    detail: "11–7, 9–11, 11–6", gamesLabel: "Won in 3 games", dateLabel: "Sat, Dec 12", a: 11, b: 6, winner: "A",
    completed: true, color: "#ff6b4a",
  },
  {
    id: "h2", opponent: "Sofia Reyes & Diego Alvarez", opponentShort: "Reyes / Alvarez", meta: "Doubles · Sunset Park",
    detail: "8–11, 11–9, 7–11", gamesLabel: "Lost in 3 games", dateLabel: "Thu, Dec 10", a: 7, b: 11, winner: "B",
    completed: true, color: "#b15cff",
  },
  {
    id: "h3", opponent: "Jordan Park", opponentShort: "Jordan Park", meta: "Singles · Downtown Rec",
    detail: "11–5, 11–8", gamesLabel: "Won in 2 games", dateLabel: "Tue, Dec 8", a: 11, b: 8, winner: "A",
    completed: true, color: "#ffb020",
  },
  {
    id: "h4", opponent: "Priya Nair & Sam Whitfield", opponentShort: "Nair / Whitfield", meta: "Doubles · Lakeside Club",
    detail: "11–9, 6–11, 9–11", gamesLabel: "Lost in 3 games", dateLabel: "Sat, Dec 5", a: 9, b: 11, winner: "B",
    completed: true, color: "#ff4a8d",
  },
];

export const WEEK_ACTIVITY = [
  { day: "Mon", minutes: 45 },
  { day: "Tue", minutes: 90 },
  { day: "Wed", minutes: 30 },
  { day: "Thu", minutes: 120 },
  { day: "Fri", minutes: 65 },
  { day: "Sat", minutes: 150 },
  { day: "Sun", minutes: 80 },
];

export const LIVE_PRESETS: LiveGamePreset[] = [
  {
    id: "live1",
    title: "Game 2 · Show Court",
    court: "Lakeside Club · Show Court",
    watchers: 24,
    elapsedLabel: "18:42 played",
    startScore: { a: 9, b: 7 },
    config: {
      format: "doubles", teamAName: "Chen & Tanaka", teamBName: "Reyes & Alvarez",
      playersA: ["Maya Chen", "Kenji Tanaka"], playersB: ["Sofia Reyes", "Diego Alvarez"],
      court: "Lakeside Club · Show Court", target: 11, winBy2: true, firstServer: "A",
    },
  },
  {
    id: "live2",
    title: "Game 1 · Court 2",
    court: "Sunset Park Courts · Court 2",
    watchers: 11,
    elapsedLabel: "09:15 played",
    startScore: { a: 4, b: 6 },
    config: {
      format: "doubles", teamAName: "Nair & Park", teamBName: "Fischer & Haddad",
      playersA: ["Priya Nair", "Jordan Park"], playersB: ["Lena Fischer", "Omar Haddad"],
      court: "Sunset Park Courts · Court 2", target: 11, winBy2: true, firstServer: "B",
    },
  },
];

export const EVENTS: GameEvent[] = [
  {
    id: "e1", title: "Tuesday Night Dink-Off", court: "Riverside Courts", day: "TUE", date: 22, month: "DEC",
    time: "6:30 – 9:00 PM", level: "3.0 – 4.5", category: "Competitive", spotsTotal: 16, spotsTaken: 13,
    price: "$8", players: [PLAYERS[0], PLAYERS[1], PLAYERS[3], YOU], host: "Maya Chen",
  },
  {
    id: "e2", title: "Beginner Social & Coaching", court: "Downtown Rec Center", day: "WED", date: 23, month: "DEC",
    time: "5:00 – 6:30 PM", level: "2.0 – 3.0", category: "Beginner Friendly", spotsTotal: 12, spotsTaken: 7,
    price: "Free", players: [PLAYERS[5], PLAYERS[7], PLAYERS[8]], host: "Priya Nair",
  },
  {
    id: "e3", title: "Winter Clash · Mixed Doubles", court: "Lakeside Club", day: "SAT", date: 26, month: "DEC",
    time: "10:00 AM – 2:00 PM", level: "3.5+", category: "Tournament", spotsTotal: 32, spotsTaken: 24,
    price: "$25", players: [PLAYERS[0], PLAYERS[2], PLAYERS[4], PLAYERS[6]], host: "Lakeside Club",
  },
  {
    id: "e4", title: "Sunrise Rally Club", court: "Sunset Park Courts", day: "THU", date: 24, month: "DEC",
    time: "7:00 – 8:30 AM", level: "All levels", category: "Social", spotsTotal: 20, spotsTaken: 11,
    price: "$5", players: [PLAYERS[3], PLAYERS[6], PLAYERS[8]], host: "Jordan Park",
  },
  {
    id: "e5", title: "Pro Court: Singles Ladder", court: "Riverside Courts", day: "FRI", date: 25, month: "DEC",
    time: "7:00 – 10:00 PM", level: "4.0+", category: "Competitive", spotsTotal: 8, spotsTaken: 6,
    price: "$12", players: [PLAYERS[0], PLAYERS[1], PLAYERS[2]], host: "Kenji Tanaka",
  },
  {
    id: "e6", title: "Family Pickle & Pizza Night", court: "Downtown Rec Center", day: "SUN", date: 27, month: "DEC",
    time: "4:00 – 6:00 PM", level: "All levels", category: "Social", spotsTotal: 24, spotsTaken: 15,
    price: "$10", players: [PLAYERS[4], PLAYERS[5], PLAYERS[7], PLAYERS[8]], host: "Sofia Reyes",
  },
];

export const HERO_PHOTO = heroPhoto;
