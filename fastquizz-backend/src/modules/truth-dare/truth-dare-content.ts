/**
 * Truth or Dare content bank (docs/truth-dare.md sections 4-6).
 *
 * The bank is validated and moderated by FastQuizz and lives in code (no AI generation at play time,
 * no DB seeding): the MVP ships a fixed, curated list. Every challenge carries the metadata the spec
 * requires (id, type, category, intensity, content). `durationSec` and `playersCount` are optional
 * hints kept for future use.
 */

export type TruthDareChallengeType = 'ACTION' | 'VERITE';

export const TRUTH_DARE_CATEGORIES = [
  'HUMOUR',
  'AMITIE',
  'COUPLE',
  'CREATIVITE',
  'CONNAISSANCE',
  'GROUPE',
] as const;

export type TruthDareCategory = (typeof TRUTH_DARE_CATEGORIES)[number];

export const MIN_INTENSITY = 1;
export const MAX_INTENSITY = 3;

export interface TruthDareChallenge {
  id: string;
  type: TruthDareChallengeType;
  category: TruthDareCategory;
  intensity: number;
  content: string;
}

export function isKnownCategory(value: unknown): value is TruthDareCategory {
  return typeof value === 'string' && (TRUTH_DARE_CATEGORIES as readonly string[]).includes(value);
}

/** Immutable room settings, echoed on every lobby/state frame (docs/truth-dare.md section 9). */
export interface TruthDareSettings {
  minPlayers: number;
  maxPlayers: number;
  turnCount: number;
  turnDurationSec: number;
  maxIntensity: number;
  categories: TruthDareCategory[];
  jokersPerPlayer: number;
}

/**
 * The curated bank. Kept intentionally compact for the MVP but spread across categories and
 * intensities so a game never repeats a challenge before the bank is exhausted (per type).
 */
export const TRUTH_DARE_BANK: TruthDareChallenge[] = [
  // ---- VERITE / intensité 1 ----
  { id: 'v-amit-1', type: 'VERITE', category: 'AMITIE', intensity: 1, content: "Quel est ton meilleur souvenir avec un ami ?" },
  { id: 'v-conna-1', type: 'VERITE', category: 'CONNAISSANCE', intensity: 1, content: "Quelle est une chose que tu aimerais changer chez toi ?" },
  { id: 'v-hum-1', type: 'VERITE', category: 'HUMOUR', intensity: 1, content: "Quelle est la chose la plus embarrassante que tu aies faite en public ?" },
  { id: 'v-crea-1', type: 'VERITE', category: 'CREATIVITE', intensity: 1, content: "Si tu pouvais inventer une chose, laquelle serait-ce ?" },
  { id: 'v-couple-1', type: 'VERITE', category: 'COUPLE', intensity: 1, content: "Quel est ton idéal dans une relation ?" },
  { id: 'v-groupe-1', type: 'VERITE', category: 'GROUPE', intensity: 1, content: "Quelle est la première impression que tu as eue du groupe ?" },
  // ---- VERITE / intensité 2 ----
  { id: 'v-amit-2', type: 'VERITE', category: 'AMITIE', intensity: 2, content: "Qui, dans ce groupe, appellerais-tu à 3h du matin en cas de problème ?" },
  { id: 'v-conna-2', type: 'VERITE', category: 'CONNAISSANCE', intensity: 2, content: "Quelle est ta plus grande peur et pourquoi ?" },
  { id: 'v-couple-2', type: 'VERITE', category: 'COUPLE', intensity: 2, content: "Qu'est-ce qui te fait craquer chez quelqu'un ?" },
  { id: 'v-hum-2', type: 'VERITE', category: 'HUMOUR', intensity: 2, content: "Raconte le moment le plus gênant de ta vie amoureuse." },
  // ---- VERITE / intensité 3 ----
  { id: 'v-conna-3', type: 'VERITE', category: 'CONNAISSANCE', intensity: 3, content: "Quel est le secret que tu n'as jamais osé dire à personne ici ?" },
  { id: 'v-couple-3', type: 'VERITE', category: 'COUPLE', intensity: 3, content: "As-tu déjà regretté une rupture ? Raconte." },

  // ---- ACTION / intensité 1 ----
  { id: 'a-hum-1', type: 'ACTION', category: 'HUMOUR', intensity: 1, content: "Imite un personnage de dessin animé pendant 15 secondes." },
  { id: 'a-crea-1', type: 'ACTION', category: 'CREATIVITE', intensity: 1, content: "Invente un slogan publicitaire pour l'objet le plus proche de toi." },
  { id: 'a-groupe-1', type: 'ACTION', category: 'GROUPE', intensity: 1, content: "Fais deviner un film au groupe uniquement avec des gestes." },
  { id: 'a-amit-1', type: 'ACTION', category: 'AMITIE', intensity: 1, content: "Fais un compliment sincère à chaque joueur." },
  { id: 'a-conna-1', type: 'ACTION', category: 'CONNAISSANCE', intensity: 1, content: "Chante le refrain d'une chanson de ton enfance." },
  { id: 'a-couple-1', type: 'ACTION', category: 'COUPLE', intensity: 1, content: "Décris ton rendez-vous idéal en 30 secondes." },
  // ---- ACTION / intensité 2 ----
  { id: 'a-hum-2', type: 'ACTION', category: 'HUMOUR', intensity: 2, content: "Laisse le joueur à ta gauche te coiffer pendant 30 secondes." },
  { id: 'a-crea-2', type: 'ACTION', category: 'CREATIVITE', intensity: 2, content: "Dessine les yeux fermés le joueur en face de toi et montre le résultat." },
  { id: 'a-groupe-2', type: 'ACTION', category: 'GROUPE', intensity: 2, content: "Organise une mini chorégraphie de 15 secondes avec deux volontaires." },
  { id: 'a-amit-2', type: 'ACTION', category: 'AMITIE', intensity: 2, content: "Échange un vêtement avec le joueur de ton choix pendant deux tours." },
  // ---- ACTION / intensité 3 ----
  { id: 'a-hum-3', type: 'ACTION', category: 'HUMOUR', intensity: 3, content: "Fais une déclaration d'amour théâtrale à un objet de la pièce." },
  { id: 'a-groupe-3', type: 'ACTION', category: 'GROUPE', intensity: 3, content: "Laisse le groupe choisir une nouvelle façon de te saluer pour le reste de la partie." },
];

/** All challenges of a given type. */
export function challengesOfType(type: TruthDareChallengeType): TruthDareChallenge[] {
  return TRUTH_DARE_BANK.filter((challenge) => challenge.type === type);
}