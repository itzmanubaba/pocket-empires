import {
  ROYAL_ATTACKS,
  UNITS,
  type AIPersonaId,
  type BiomeId,
  type CampaignSpecialtyId,
  type CivId,
  type DailyModifierId,
  type DifficultyId,
  type RoyalAttackSpec,
  type SkirmishSpec,
  type UnitKind,
} from '../types/rts.js';
import { generateDailySpec } from './dailyGenerator.js';
import { hashString, todayDateKey } from './rng.js';

export const TOTAL_CAMPAIGN_LEVELS = 50;
export const MAX_CAMPAIGN_CROWNS = TOTAL_CAMPAIGN_LEVELS * 3;
export const CAMPAIGN_SCHEMA_VERSION = 1;

export interface CampaignChapter {
  id: 1 | 2 | 3 | 4 | 5;
  roman: 'I' | 'II' | 'III' | 'IV' | 'V';
  title: string;
  shortTitle: string;
  startLevel: number;
  endLevel: number;
  subtitle: string;
}

export const CAMPAIGN_CHAPTERS: readonly CampaignChapter[] = [
  {
    id: 1,
    roman: 'I',
    title: 'Border Fords',
    shortTitle: '1-10',
    startLevel: 1,
    endLevel: 10,
    subtitle: 'Fast river raids & basic unit counters',
  },
  {
    id: 2,
    roman: 'II',
    title: 'Royal Bridges',
    shortTitle: '11-20',
    startLevel: 11,
    endLevel: 20,
    subtitle: 'Fortified crossings & Royal Decrees',
  },
  {
    id: 3,
    roman: 'III',
    title: 'Sacred Valleys',
    shortTitle: '21-30',
    startLevel: 21,
    endLevel: 30,
    subtitle: 'Twin Guard Towers, Relics & Wololo Monks',
  },
  {
    id: 4,
    roman: 'IV',
    title: 'Warlord Passes',
    shortTitle: '31-40',
    startLevel: 31,
    endLevel: 40,
    subtitle: 'Veteran CPU counters & Castle Age sieges',
  },
  {
    id: 5,
    roman: 'V',
    title: 'Imperial Citadels',
    shortTitle: '41-50',
    startLevel: 41,
    endLevel: 50,
    subtitle: 'Walled Citadels, Trebuchets & Grand Warlords',
  },
];

interface RawLevelDef {
  level: number;
  mapName: string;
  biome: BiomeId;
  chokepointStyle: SkirmishSpec['chokepointStyle'];
  playerCiv: CivId;
  enemyCiv: CivId;
  aiPersona: AIPersonaId;
  aiLeaderName: string;
  modifier: DailyModifierId;
  parSec: number;
  battleLimitSec: number;
  tacticalHint: string;
}

const RAW_LEVELS: readonly RawLevelDef[] = [
  // CHAPTER I: BORDER FORDS (Levels 1-10)
  {
    level: 1,
    mapName: 'Greenwood Brook',
    biome: 'sherwood',
    chokepointStyle: 'twin_fords',
    playerCiv: 'franks',
    enemyCiv: 'vikings',
    aiPersona: 'viking_jarl',
    aiLeaderName: 'Jarl Haakon',
    modifier: 'standard',
    parSec: 65,
    battleLimitSec: 135,
    tacticalHint: 'Pump Swordsmen fast from your Barracks & charge across the river ford!',
  },
  {
    level: 2,
    mapName: 'Oakvale Shallows',
    biome: 'sherwood',
    chokepointStyle: 'twin_fords',
    playerCiv: 'britons',
    enemyCiv: 'vikings',
    aiPersona: 'viking_jarl',
    aiLeaderName: 'Erik Ironhide',
    modifier: 'fletchers_wind',
    parSec: 68,
    battleLimitSec: 135,
    tacticalHint: 'Drop an Archery Range fast—Briton Longbows shred Viking raiders from afar!',
  },
  {
    level: 3,
    mapName: 'Amber Meadow',
    biome: 'autumn_steppe',
    chokepointStyle: 'open_steppe',
    playerCiv: 'franks',
    enemyCiv: 'britons',
    aiPersona: 'longbow_earl',
    aiLeaderName: 'Earl Godwin',
    modifier: 'standard',
    parSec: 70,
    battleLimitSec: 135,
    tacticalHint: 'Build a Stable fast & trample Earl Godwin’s archers with Frankish Knights!',
  },
  {
    level: 4,
    mapName: 'Timber Crossing',
    biome: 'sherwood',
    chokepointStyle: 'central_bridge',
    playerCiv: 'vikings',
    enemyCiv: 'franks',
    aiPersona: 'knight_baron',
    aiLeaderName: 'Duke Roland',
    modifier: 'timber_boom',
    parSec: 72,
    battleLimitSec: 135,
    tacticalHint: 'Train Pikemen (3x vs Cavalry) to impale Duke Roland’s Knights on the bridge!',
  },
  {
    level: 5,
    mapName: 'Sheriff’s Toll Bridge',
    biome: 'sherwood',
    chokepointStyle: 'central_bridge',
    playerCiv: 'franks',
    enemyCiv: 'britons',
    aiPersona: 'longbow_earl',
    aiLeaderName: 'Sheriff Fitzroy',
    modifier: 'fletchers_wind',
    parSec: 75,
    battleLimitSec: 140,
    tacticalHint: 'BOSS: Sheriff Fitzroy guards the bridge with a Tower & Longbows—rush Knights!',
  },
  {
    level: 6,
    mapName: 'Sunlit Gold Ford',
    biome: 'gold_rush',
    chokepointStyle: 'twin_fords',
    playerCiv: 'mongols',
    enemyCiv: 'franks',
    aiPersona: 'knight_baron',
    aiLeaderName: 'Baron Guiscard',
    modifier: 'gold_fever',
    parSec: 74,
    battleLimitSec: 140,
    tacticalHint: 'Rich gold veins fuel fast Mongol Knights & Pikemen across both river fords!',
  },
  {
    level: 7,
    mapName: 'Redleaf Steppe',
    biome: 'autumn_steppe',
    chokepointStyle: 'open_steppe',
    playerCiv: 'britons',
    enemyCiv: 'vikings',
    aiPersona: 'viking_jarl',
    aiLeaderName: 'Freydis Redshield',
    modifier: 'iron_vanguard',
    parSec: 75,
    battleLimitSec: 140,
    tacticalHint: 'Freydis floods fast infantry—screen with Swordsmen & volley with Longbows!',
  },
  {
    level: 8,
    mapName: 'Palm Oasis Run',
    biome: 'oasis',
    chokepointStyle: 'open_steppe',
    playerCiv: 'mongols',
    enemyCiv: 'britons',
    aiPersona: 'longbow_earl',
    aiLeaderName: 'Lady Rowena',
    modifier: 'standard',
    parSec: 75,
    battleLimitSec: 140,
    tacticalHint: 'Blitz across the open desert ford with swift Mongol Scouts & Heavy Knights!',
  },
  {
    level: 9,
    mapName: 'Whispering Causeway',
    biome: 'black_forest',
    chokepointStyle: 'central_bridge',
    playerCiv: 'teutons',
    enemyCiv: 'vikings',
    aiPersona: 'viking_jarl',
    aiLeaderName: 'Erik Ironhide',
    modifier: 'timber_boom',
    parSec: 78,
    battleLimitSec: 140,
    tacticalHint: 'Hold the forest bridge with Teuton towers, mass Swordsmen & counter-surge!',
  },
  {
    level: 10,
    mapName: 'Jarl Haakon’s Iron Ford',
    biome: 'highlands',
    chokepointStyle: 'central_bridge',
    playerCiv: 'franks',
    enemyCiv: 'vikings',
    aiPersona: 'viking_jarl',
    aiLeaderName: 'Jarl Haakon',
    modifier: 'iron_vanguard',
    parSec: 80,
    battleLimitSec: 145,
    tacticalHint: 'CHAPTER BOSS: Jarl Haakon’s walled Highland Keep—mass Knights & Archers fast!',
  },

  // CHAPTER II: ROYAL BRIDGES (Levels 11-20)
  {
    level: 11,
    mapName: 'King’s Stone Bridge',
    biome: 'sherwood',
    chokepointStyle: 'central_bridge',
    playerCiv: 'britons',
    enemyCiv: 'franks',
    aiPersona: 'knight_baron',
    aiLeaderName: 'Countess Alix',
    modifier: 'standard',
    parSec: 78,
    battleLimitSec: 145,
    tacticalHint: 'Pair Pikemen in front of Briton Longbows to break Countess Alix’s cavalry!',
  },
  {
    level: 12,
    mapName: 'Gilded Twin Fords',
    biome: 'gold_rush',
    chokepointStyle: 'twin_fords',
    playerCiv: 'byzantines',
    enemyCiv: 'franks',
    aiPersona: 'knight_baron',
    aiLeaderName: 'Duke Roland',
    modifier: 'gold_fever',
    parSec: 80,
    battleLimitSec: 145,
    tacticalHint: 'Build a Monastery fast & Wololo Duke Roland’s Heavy Knights to your side!',
  },
  {
    level: 13,
    mapName: 'Mirage Crossing',
    biome: 'oasis',
    chokepointStyle: 'twin_fords',
    playerCiv: 'franks',
    enemyCiv: 'britons',
    aiPersona: 'longbow_earl',
    aiLeaderName: 'Sheriff Fitzroy',
    modifier: 'fletchers_wind',
    parSec: 80,
    battleLimitSec: 145,
    tacticalHint: 'Flank across both desert fords with Frankish Knights before archers mass!',
  },
  {
    level: 14,
    mapName: 'Ironwood Narrows',
    biome: 'black_forest',
    chokepointStyle: 'canyon_pass',
    playerCiv: 'vikings',
    enemyCiv: 'teutons',
    aiPersona: 'knight_baron',
    aiLeaderName: 'Baron Guiscard',
    modifier: 'timber_boom',
    parSec: 82,
    battleLimitSec: 145,
    tacticalHint: 'Fast Viking Pikemen & Swordsmen swarm through the narrow forest canyon!',
  },
  {
    level: 15,
    mapName: 'Countess Alix’s Lance',
    biome: 'autumn_steppe',
    chokepointStyle: 'twin_fords',
    playerCiv: 'vikings',
    enemyCiv: 'franks',
    aiPersona: 'knight_baron',
    aiLeaderName: 'Countess Alix',
    modifier: 'iron_vanguard',
    parSec: 84,
    battleLimitSec: 150,
    tacticalHint: 'BOSS: Countess Alix charges early—spam fast Pikemen & counter-push her Keep!',
  },
  {
    level: 16,
    mapName: 'Highland Watch',
    biome: 'highlands',
    chokepointStyle: 'central_bridge',
    playerCiv: 'teutons',
    enemyCiv: 'britons',
    aiPersona: 'longbow_earl',
    aiLeaderName: 'Lady Rowena',
    modifier: 'fletchers_wind',
    parSec: 84,
    battleLimitSec: 145,
    tacticalHint: 'Advance to Castle Age II & smash Lady Rowena’s towered bridge with Knights!',
  },
  {
    level: 17,
    mapName: 'Banner Plains',
    biome: 'autumn_steppe',
    chokepointStyle: 'open_steppe',
    playerCiv: 'mongols',
    enemyCiv: 'vikings',
    aiPersona: 'viking_jarl',
    aiLeaderName: 'Jarl Haakon',
    modifier: 'standard',
    parSec: 82,
    battleLimitSec: 145,
    tacticalHint: 'Outpace Jarl Haakon on the open steppe with Mongol Archers & Cavalry!',
  },
  {
    level: 18,
    mapName: 'Crown Vein Bridge',
    biome: 'gold_rush',
    chokepointStyle: 'central_bridge',
    playerCiv: 'franks',
    enemyCiv: 'byzantines',
    aiPersona: 'monk_abbot',
    aiLeaderName: 'Brother Theodoric',
    modifier: 'gold_fever',
    parSec: 85,
    battleLimitSec: 145,
    tacticalHint: 'Snipe Brother Theodoric’s Monks with Archers before sending Knights in!',
  },
  {
    level: 19,
    mapName: 'Misty Crag Pass',
    biome: 'highlands',
    chokepointStyle: 'canyon_pass',
    playerCiv: 'britons',
    enemyCiv: 'teutons',
    aiPersona: 'knight_baron',
    aiLeaderName: 'Baron Guiscard',
    modifier: 'standard',
    parSec: 86,
    battleLimitSec: 145,
    tacticalHint: 'Hold the canyon mouth with Pikemen while Briton Longbows rain over the crags!',
  },
  {
    level: 20,
    mapName: 'Duke Roland’s Bastion',
    biome: 'sherwood',
    chokepointStyle: 'central_bridge',
    playerCiv: 'byzantines',
    enemyCiv: 'franks',
    aiPersona: 'knight_baron',
    aiLeaderName: 'Duke Roland',
    modifier: 'gold_fever',
    parSec: 88,
    battleLimitSec: 150,
    tacticalHint: 'CHAPTER BOSS: Fortified bridge & Paladins—convert with Monks & deploy Siege!',
  },

  // CHAPTER III: SACRED VALLEYS (Levels 21-30 — Twin Guard Towers!)
  {
    level: 21,
    mapName: 'Abbey of Twin Fords',
    biome: 'sherwood',
    chokepointStyle: 'twin_fords',
    playerCiv: 'byzantines',
    enemyCiv: 'teutons',
    aiPersona: 'monk_abbot',
    aiLeaderName: 'Brother Theodoric',
    modifier: 'wololo_sabbath',
    parSec: 86,
    battleLimitSec: 150,
    tacticalHint: 'Twin Guard Towers guard the north bank! Cheap Monks earn +50G per Wololo!',
  },
  {
    level: 22,
    mapName: 'Golden Springs',
    biome: 'oasis',
    chokepointStyle: 'open_steppe',
    playerCiv: 'mongols',
    enemyCiv: 'byzantines',
    aiPersona: 'monk_abbot',
    aiLeaderName: 'Prior Simeon',
    modifier: 'gold_fever',
    parSec: 86,
    battleLimitSec: 150,
    tacticalHint: 'Claim Sacred Relics with fast Scouts & overwhelm Prior Simeon’s Twin Towers!',
  },
  {
    level: 23,
    mapName: 'Dark Timber Abbey',
    biome: 'black_forest',
    chokepointStyle: 'central_bridge',
    playerCiv: 'franks',
    enemyCiv: 'byzantines',
    aiPersona: 'monk_abbot',
    aiLeaderName: 'Abbot Balthazar',
    modifier: 'wololo_sabbath',
    parSec: 88,
    battleLimitSec: 150,
    tacticalHint: 'Hit Castle Age fast & hurl Trebuchet boulders over the bridge into Twin Towers!',
  },
  {
    level: 24,
    mapName: 'Amber Relic Ford',
    biome: 'autumn_steppe',
    chokepointStyle: 'twin_fords',
    playerCiv: 'vikings',
    enemyCiv: 'mongols',
    aiPersona: 'longbow_earl',
    aiLeaderName: 'Earl Godwin',
    modifier: 'iron_vanguard',
    parSec: 86,
    battleLimitSec: 150,
    tacticalHint: 'Flood fast Viking Men-at-Arms across both fords to crack the Twin Towers!',
  },
  {
    level: 25,
    mapName: 'Prior Simeon’s Sanctum',
    biome: 'gold_rush',
    chokepointStyle: 'central_bridge',
    playerCiv: 'britons',
    enemyCiv: 'byzantines',
    aiPersona: 'monk_abbot',
    aiLeaderName: 'Prior Simeon',
    modifier: 'wololo_sabbath',
    parSec: 90,
    battleLimitSec: 150,
    tacticalHint: 'BOSS: Veteran Sanctum with Monks & Twin Towers—outrange them with Longbows!',
  },
  {
    level: 26,
    mapName: 'Canyon of Echoes',
    biome: 'highlands',
    chokepointStyle: 'canyon_pass',
    playerCiv: 'teutons',
    enemyCiv: 'vikings',
    aiPersona: 'viking_jarl',
    aiLeaderName: 'Freydis Redshield',
    modifier: 'timber_boom',
    parSec: 90,
    battleLimitSec: 150,
    tacticalHint: 'Build a forward Teuton Watchtower & push Castle Age Knights up the canyon!',
  },
  {
    level: 27,
    mapName: 'Dunes of Damascus',
    biome: 'oasis',
    chokepointStyle: 'twin_fords',
    playerCiv: 'byzantines',
    enemyCiv: 'mongols',
    aiPersona: 'knight_baron',
    aiLeaderName: 'Countess Alix',
    modifier: 'fletchers_wind',
    parSec: 88,
    battleLimitSec: 150,
    tacticalHint: 'Counter Mongol Raiders with Pikemen & Byzantine Monks across the oasis fords!',
  },
  {
    level: 28,
    mapName: 'Sherwood Outpost',
    biome: 'sherwood',
    chokepointStyle: 'central_bridge',
    playerCiv: 'mongols',
    enemyCiv: 'britons',
    aiPersona: 'longbow_earl',
    aiLeaderName: 'Sheriff Fitzroy',
    modifier: 'fletchers_wind',
    parSec: 90,
    battleLimitSec: 150,
    tacticalHint: 'Sheriff Fitzroy’s Longbows have extra range—dive fast with Heavy Cavalry!',
  },
  {
    level: 29,
    mapName: 'Sunlit Lode',
    biome: 'gold_rush',
    chokepointStyle: 'open_steppe',
    playerCiv: 'franks',
    enemyCiv: 'teutons',
    aiPersona: 'monk_abbot',
    aiLeaderName: 'Abbot Balthazar',
    modifier: 'gold_fever',
    parSec: 90,
    battleLimitSec: 150,
    tacticalHint: 'Race to Castle Age II & deploy a Counterweight Trebuchet with Knight escorts!',
  },
  {
    level: 30,
    mapName: 'Abbot Balthazar’s Shrine',
    biome: 'gold_rush',
    chokepointStyle: 'twin_fords',
    playerCiv: 'franks',
    enemyCiv: 'byzantines',
    aiPersona: 'monk_abbot',
    aiLeaderName: 'Abbot Balthazar',
    modifier: 'wololo_sabbath',
    parSec: 92,
    battleLimitSec: 155,
    tacticalHint: 'CHAPTER BOSS: Walled Sacred Shrine—breach the walls with Trebuchets & Knights!',
  },

  // CHAPTER IV: WARLORD PASSES (Levels 31-40 — Veteran Adaptive CPU!)
  {
    level: 31,
    mapName: 'Iron Gorge',
    biome: 'highlands',
    chokepointStyle: 'canyon_pass',
    playerCiv: 'franks',
    enemyCiv: 'teutons',
    aiPersona: 'knight_baron',
    aiLeaderName: 'Baron Guiscard',
    modifier: 'iron_vanguard',
    parSec: 92,
    battleLimitSec: 155,
    tacticalHint: 'Veteran CPU adapts to your army—mix Knights, Pikemen & Archers cleanly!',
  },
  {
    level: 32,
    mapName: 'Steppe Thunder',
    biome: 'autumn_steppe',
    chokepointStyle: 'open_steppe',
    playerCiv: 'mongols',
    enemyCiv: 'franks',
    aiPersona: 'knight_baron',
    aiLeaderName: 'Duke Roland',
    modifier: 'standard',
    parSec: 90,
    battleLimitSec: 155,
    tacticalHint: 'Open steppe brawl! Screen with Pikemen while Mongol Knights flank the Towers!',
  },
  {
    level: 33,
    mapName: 'Blackwood Siege',
    biome: 'black_forest',
    chokepointStyle: 'canyon_pass',
    playerCiv: 'britons',
    enemyCiv: 'vikings',
    aiPersona: 'viking_jarl',
    aiLeaderName: 'Jarl Haakon',
    modifier: 'timber_boom',
    parSec: 94,
    battleLimitSec: 155,
    tacticalHint: 'Fast timber boom—advance to Castle Age & shell Jarl Haakon’s Twin Towers!',
  },
  {
    level: 34,
    mapName: 'Oasis Ambush',
    biome: 'oasis',
    chokepointStyle: 'twin_fords',
    playerCiv: 'vikings',
    enemyCiv: 'mongols',
    aiPersona: 'longbow_earl',
    aiLeaderName: 'Lady Rowena',
    modifier: 'fletchers_wind',
    parSec: 92,
    battleLimitSec: 155,
    tacticalHint: 'Split fast Viking infantry & Knights across both fords to overwhelm the flank!',
  },
  {
    level: 35,
    mapName: 'Lady Rowena’s Redoubt',
    biome: 'sherwood',
    chokepointStyle: 'central_bridge',
    playerCiv: 'teutons',
    enemyCiv: 'britons',
    aiPersona: 'longbow_earl',
    aiLeaderName: 'Lady Rowena',
    modifier: 'fletchers_wind',
    parSec: 95,
    battleLimitSec: 155,
    tacticalHint: 'BOSS: Walled Longbow Redoubt—use Castle Age Trebuchets to shatter her towers!',
  },
  {
    level: 36,
    mapName: 'Gilded Causeway',
    biome: 'gold_rush',
    chokepointStyle: 'central_bridge',
    playerCiv: 'byzantines',
    enemyCiv: 'vikings',
    aiPersona: 'viking_jarl',
    aiLeaderName: 'Erik Ironhide',
    modifier: 'gold_fever',
    parSec: 94,
    battleLimitSec: 155,
    tacticalHint: 'Hold the golden bridge with Archers & Monks, then march a Trebuchet across!',
  },
  {
    level: 37,
    mapName: 'Crimson Steppe',
    biome: 'autumn_steppe',
    chokepointStyle: 'twin_fords',
    playerCiv: 'franks',
    enemyCiv: 'mongols',
    aiPersona: 'knight_baron',
    aiLeaderName: 'Countess Alix',
    modifier: 'iron_vanguard',
    parSec: 94,
    battleLimitSec: 155,
    tacticalHint: 'Cavalry clash! Mix cheap Pikemen into your Frankish Paladin charge!',
  },
  {
    level: 38,
    mapName: 'Monastery Crags',
    biome: 'highlands',
    chokepointStyle: 'central_bridge',
    playerCiv: 'mongols',
    enemyCiv: 'byzantines',
    aiPersona: 'monk_abbot',
    aiLeaderName: 'Brother Theodoric',
    modifier: 'wololo_sabbath',
    parSec: 95,
    battleLimitSec: 155,
    tacticalHint: 'Focus down enemy Monks fast before they turn your Knights against you!',
  },
  {
    level: 39,
    mapName: 'Deep Pine Fortress',
    biome: 'black_forest',
    chokepointStyle: 'canyon_pass',
    playerCiv: 'teutons',
    enemyCiv: 'franks',
    aiPersona: 'knight_baron',
    aiLeaderName: 'Duke Roland',
    modifier: 'timber_boom',
    parSec: 96,
    battleLimitSec: 155,
    tacticalHint: 'Fortify the canyon choke with Pikemen & Teuton Towers, then push with Siege!',
  },
  {
    level: 40,
    mapName: 'Khan’s Steppe Stronghold',
    biome: 'autumn_steppe',
    chokepointStyle: 'open_steppe',
    playerCiv: 'franks',
    enemyCiv: 'mongols',
    aiPersona: 'knight_baron',
    aiLeaderName: 'Baron Guiscard',
    modifier: 'gold_fever',
    parSec: 98,
    battleLimitSec: 160,
    tacticalHint: 'CHAPTER BOSS: Relentless Mongol Cavalry waves—wall up, mass Pikemen & Siege!',
  },

  // CHAPTER V: IMPERIAL CITADELS (Levels 41-50 — Imperial Grand Finale!)
  {
    level: 41,
    mapName: 'Imperial Gate',
    biome: 'highlands',
    chokepointStyle: 'central_bridge',
    playerCiv: 'britons',
    enemyCiv: 'teutons',
    aiPersona: 'knight_baron',
    aiLeaderName: 'Baron Guiscard',
    modifier: 'iron_vanguard',
    parSec: 98,
    battleLimitSec: 160,
    tacticalHint: 'Imperial Warlords deploy Castle Age Siege—advance fast & snipe their Trebuchet!',
  },
  {
    level: 42,
    mapName: 'Mirage Citadel',
    biome: 'oasis',
    chokepointStyle: 'twin_fords',
    playerCiv: 'franks',
    enemyCiv: 'byzantines',
    aiPersona: 'monk_abbot',
    aiLeaderName: 'Prior Simeon',
    modifier: 'wololo_sabbath',
    parSec: 98,
    battleLimitSec: 160,
    tacticalHint: 'Storm across Twin Fords with Knights & Archers before Imperial Monks mass!',
  },
  {
    level: 43,
    mapName: 'Dark Forest Bastion',
    biome: 'black_forest',
    chokepointStyle: 'canyon_pass',
    playerCiv: 'vikings',
    enemyCiv: 'britons',
    aiPersona: 'longbow_earl',
    aiLeaderName: 'Sheriff Fitzroy',
    modifier: 'timber_boom',
    parSec: 100,
    battleLimitSec: 160,
    tacticalHint: 'Break Sheriff Fitzroy’s canyon Watchtowers with twin Counterweight Trebuchets!',
  },
  {
    level: 44,
    mapName: 'Sovereign’s Lode',
    biome: 'gold_rush',
    chokepointStyle: 'twin_fords',
    playerCiv: 'mongols',
    enemyCiv: 'franks',
    aiPersona: 'knight_baron',
    aiLeaderName: 'Duke Roland',
    modifier: 'gold_fever',
    parSec: 100,
    battleLimitSec: 160,
    tacticalHint: 'High-gold Imperial brawl! Keep Barracks, Stable & Siege pumping non-stop!',
  },
  {
    level: 45,
    mapName: 'Teutonic Iron Keep',
    biome: 'black_forest',
    chokepointStyle: 'central_bridge',
    playerCiv: 'byzantines',
    enemyCiv: 'teutons',
    aiPersona: 'monk_abbot',
    aiLeaderName: 'Abbot Balthazar',
    modifier: 'iron_vanguard',
    parSec: 102,
    battleLimitSec: 160,
    tacticalHint: 'BOSS: Long-range Teuton Towers & Walls—deploy Trebuchets & Wololo Monks!',
  },
  {
    level: 46,
    mapName: 'Storm over Sherwood',
    biome: 'sherwood',
    chokepointStyle: 'twin_fords',
    playerCiv: 'franks',
    enemyCiv: 'britons',
    aiPersona: 'longbow_earl',
    aiLeaderName: 'Earl Godwin',
    modifier: 'fletchers_wind',
    parSec: 100,
    battleLimitSec: 160,
    tacticalHint: 'Charge Castle Age Frankish Knights across both fords to crush the Longbows!',
  },
  {
    level: 47,
    mapName: 'Viking Fjord Pass',
    biome: 'highlands',
    chokepointStyle: 'canyon_pass',
    playerCiv: 'teutons',
    enemyCiv: 'vikings',
    aiPersona: 'viking_jarl',
    aiLeaderName: 'Freydis Redshield',
    modifier: 'iron_vanguard',
    parSec: 102,
    battleLimitSec: 160,
    tacticalHint: 'Anchor the fjord choke with Teuton Towers & hammer forward with Trebuchets!',
  },
  {
    level: 48,
    mapName: 'Golden Horde Plains',
    biome: 'autumn_steppe',
    chokepointStyle: 'open_steppe',
    playerCiv: 'britons',
    enemyCiv: 'mongols',
    aiPersona: 'knight_baron',
    aiLeaderName: 'Countess Alix',
    modifier: 'fletchers_wind',
    parSec: 102,
    battleLimitSec: 160,
    tacticalHint: 'Form a wall of Pikemen in front of Castle Age Longbows & push across the river!',
  },
  {
    level: 49,
    mapName: 'Cataphract Ford',
    biome: 'gold_rush',
    chokepointStyle: 'central_bridge',
    playerCiv: 'franks',
    enemyCiv: 'byzantines',
    aiPersona: 'monk_abbot',
    aiLeaderName: 'Abbot Balthazar',
    modifier: 'wololo_sabbath',
    parSec: 105,
    battleLimitSec: 165,
    tacticalHint: 'Penultimate Citadel! Break the bridge walls with Siege & surge your full host!',
  },
  {
    level: 50,
    mapName: 'Emperor’s Golden Citadel',
    biome: 'gold_rush',
    chokepointStyle: 'twin_fords',
    playerCiv: 'franks',
    enemyCiv: 'teutons',
    aiPersona: 'knight_baron',
    aiLeaderName: 'Duke Roland',
    modifier: 'gold_fever',
    parSec: 110,
    battleLimitSec: 165,
    tacticalHint: 'FINAL BOSS (LV. 50): Walled Imperial Citadel! Build fast, hit Age II & conquer!',
  },
];

interface LevelSpecialtyConfig {
  specialtyTitle: string;
  specialtySummary: string;
  specialtyRule: CampaignSpecialtyId;
  unlockBadge?: string;
  startingPlayerUnits?: UnitKind[];
  startingEnemyUnits?: UnitKind[];
}

const LEVEL_SPECIALTIES: Record<number, LevelSpecialtyConfig> = {
  1: {
    unlockBadge: 'NEW: Swordsman & Scout',
    specialtyTitle: 'Vanguard Steel',
    specialtySummary: 'Swordsmen deal +25% melee damage & train rapidly!',
    specialtyRule: 'vanguard_steel',
  },
  2: {
    unlockBadge: 'NEW TROOP: Longbow Archer',
    specialtyTitle: 'Feathered Longbows',
    specialtySummary: 'Starts with a free Archer; Archers gain +1.1 range!',
    specialtyRule: 'fletcher_longbows',
    startingPlayerUnits: ['archer'],
  },
  3: {
    unlockBadge: 'NEW ATTACK: Flaming Arrow Rain',
    specialtyTitle: 'Incendiary Sky Volley',
    specialtySummary: 'Unlocks Arrow Rain [C] sky-strike (-4s faster cooldown)!',
    specialtyRule: 'sky_volley',
  },
  4: {
    unlockBadge: 'NEW TROOP: Halberd Pikeman',
    specialtyTitle: 'Bristling Spearwall',
    specialtySummary: 'Free Pikeman vanguard; Pikemen deal +25% bonus vs Cavalry!',
    specialtyRule: 'halberd_wall',
    startingPlayerUnits: ['pikeman'],
  },
  5: {
    unlockBadge: 'NEW TROOP: Heavy Knight',
    specialtyTitle: 'Royal Lance Charge',
    specialtySummary: 'Free Heavy Knight at 0:00 & +20% Cavalry charge speed!',
    specialtyRule: 'heavy_lances',
    startingPlayerUnits: ['knight'],
  },
  6: {
    specialtyTitle: 'Golden Outriders',
    specialtySummary: '1.5x Warchest income & twin cavalry outriders at the ford!',
    specialtyRule: 'blitz_warchest',
    startingPlayerUnits: ['knight'],
    startingEnemyUnits: ['knight'],
  },
  7: {
    specialtyTitle: 'Flaming Bodkin Arrows',
    specialtySummary: 'Archers fire incendiary arrows (+1.1 range & extra tower burn)!',
    specialtyRule: 'fletcher_longbows',
    startingPlayerUnits: ['archer'],
  },
  8: {
    unlockBadge: 'NEW ATTACK: Royal War-Horn',
    specialtyTitle: 'Bloodlust War-Horn',
    specialtySummary: 'Unlocks War-Horn [V]: heals army +22 HP & +35% attack fury!',
    specialtyRule: 'war_horn_fury',
  },
  9: {
    specialtyTitle: 'Teutonic Tempered Blade',
    specialtySummary: 'Infantry & Swordsmen strike +25% harder on the timber bridge!',
    specialtyRule: 'vanguard_steel',
    startingPlayerUnits: ['militia'],
  },
  10: {
    unlockBadge: 'NEW WEAPON: Scorpion Ballista',
    specialtyTitle: 'Piercing Steel Bolts',
    specialtySummary: 'Free Scorpion Ballista firing heavy armor-piercing bolts!',
    specialtyRule: 'piercing_ballista',
    startingPlayerUnits: ['ballista'],
  },
  11: {
    specialtyTitle: 'Twin-Bolt Overwatch',
    specialtySummary: 'Scorpion Ballistas reload +30% faster against Frankish Knights!',
    specialtyRule: 'piercing_ballista',
    startingPlayerUnits: ['pikeman'],
  },
  12: {
    unlockBadge: 'NEW TROOP: Battle Monk (Wololo!)',
    specialtyTitle: 'Sacred Wololo Chant',
    specialtySummary: 'Free Monk at 0:00; Monks convert enemy Knights +35% faster!',
    specialtyRule: 'sacred_wololo',
    startingPlayerUnits: ['monk'],
  },
  13: {
    specialtyTitle: 'Oasis Cavalry Blitz',
    specialtySummary: '1.5x Royal Warchest flow & fast Heavy Lance speed!',
    specialtyRule: 'blitz_warchest',
    startingPlayerUnits: ['scout'],
  },
  14: {
    specialtyTitle: 'Canyon Halberd Phalanx',
    specialtySummary: 'Starts with 2 Pikemen holding the narrow Black Forest gorge!',
    specialtyRule: 'halberd_wall',
    startingPlayerUnits: ['pikeman', 'pikeman'],
  },
  15: {
    unlockBadge: 'NEW MYTHIC: FIRE DRAGON!',
    specialtyTitle: 'Dragon Hatchery Awakening',
    specialtySummary: 'A winged FIRE DRAGON hatches at 0:00 & flies straight over rivers!',
    specialtyRule: 'dragon_awakening',
    startingPlayerUnits: ['dragon'],
  },
  16: {
    specialtyTitle: 'Dragonhunter Crossbows',
    specialtySummary: 'Rival fields a Dread Dragon—shoot it down with Ballistas (2.3x)!',
    specialtyRule: 'piercing_ballista',
    startingPlayerUnits: ['ballista'],
    startingEnemyUnits: ['dragon'],
  },
  17: {
    specialtyTitle: 'Steppe Sky & Saddle',
    specialtySummary: 'Fire Dragons & Cavalry fly and gallop +20% faster!',
    specialtyRule: 'dragon_skies',
    startingPlayerUnits: ['knight'],
  },
  18: {
    unlockBadge: 'NEW ATTACK: Greek Fire Strike',
    specialtyTitle: 'Byzantine Alchemist Naphtha',
    specialtySummary: 'Unlocks Greek Fire [N]: hurls 95-damage firebombs onto Towers!',
    specialtyRule: 'greek_naphtha',
  },
  19: {
    specialtyTitle: 'Crag Ballista Battery',
    specialtySummary: 'Free Ballista & Archer squad commanding the mountain crags!',
    specialtyRule: 'piercing_ballista',
    startingPlayerUnits: ['ballista', 'archer'],
  },
  20: {
    unlockBadge: 'NEW SIEGE: Trebuchet',
    specialtyTitle: 'Royal Counterweight Siege',
    specialtySummary: 'Duke Roland unleashes a Red Dragon—counter with Ballistas & Siege!',
    specialtyRule: 'royal_trebuchets',
    startingPlayerUnits: ['ballista'],
    startingEnemyUnits: ['dragon'],
  },
  21: {
    specialtyTitle: 'Relic Sabbath Zeal',
    specialtySummary: 'Monks chant Wololo +35% faster & earn +50 Gold per conversion!',
    specialtyRule: 'sacred_wololo',
    startingPlayerUnits: ['monk'],
  },
  22: {
    specialtyTitle: 'Twin-Drake Oasis Duel',
    specialtySummary: 'Both empires launch a winged Fire Dragon over the desert springs!',
    specialtyRule: 'dragon_skies',
    startingPlayerUnits: ['dragon'],
    startingEnemyUnits: ['dragon'],
  },
  23: {
    specialtyTitle: 'Naphtha Bridge Siege',
    specialtySummary: 'Greek Fire Strike recharges -5s faster & scorches Twin Towers!',
    specialtyRule: 'greek_naphtha',
  },
  24: {
    unlockBadge: 'NEW BEAST: War Elephant',
    specialtyTitle: 'Tusked Stampede',
    specialtySummary: 'Free Armored War Elephant (265 HP + trample cleave) at the ford!',
    specialtyRule: 'elephant_stampede',
    startingPlayerUnits: ['war_elephant'],
  },
  25: {
    specialtyTitle: 'Sanctum of Fire & Faith',
    specialtySummary: 'Prior Simeon defends with Monks & a Sanctum Fire Dragon!',
    specialtyRule: 'fletcher_longbows',
    startingPlayerUnits: ['ballista'],
    startingEnemyUnits: ['dragon', 'monk'],
  },
  26: {
    specialtyTitle: 'Highland Juggernaut Herd',
    specialtySummary: 'War Elephants gain +60 HP & crush canyon towers with 2.1x might!',
    specialtyRule: 'elephant_stampede',
    startingPlayerUnits: ['war_elephant'],
  },
  27: {
    specialtyTitle: 'Mirage Repeating Bolts',
    specialtySummary: 'Starts with twin Scorpion Ballistas to pierce enemy War-Beasts!',
    specialtyRule: 'piercing_ballista',
    startingPlayerUnits: ['ballista', 'pikeman'],
    startingEnemyUnits: ['war_elephant'],
  },
  28: {
    unlockBadge: 'NEW ATTACK: Sky Dragon Fury',
    specialtyTitle: 'Elder Drake Descent',
    specialtySummary: 'Unlocks Dragon Fury [M]: Elder Sky-Dragon firestorm across enemy lines!',
    specialtyRule: 'dragon_skies',
  },
  29: {
    specialtyTitle: 'Gilded Dragon Hoard',
    specialtySummary: '1.5x Royal Warchest gold & cheaper Fire Dragon hatching!',
    specialtyRule: 'dragon_awakening',
    startingPlayerUnits: ['knight'],
  },
  30: {
    specialtyTitle: 'Shrine of Twin Dragons',
    specialtySummary: 'Abbot Balthazar fields a Fire Dragon & War Elephant—bring everything!',
    specialtyRule: 'royal_trebuchets',
    startingPlayerUnits: ['dragon'],
    startingEnemyUnits: ['dragon', 'war_elephant'],
  },
  31: {
    specialtyTitle: 'Iron Gorge Lancers',
    specialtySummary: 'Starts with Heavy Knight + Pikeman & +20% cavalry charge speed!',
    specialtyRule: 'heavy_lances',
    startingPlayerUnits: ['knight', 'pikeman'],
  },
  32: {
    unlockBadge: 'NEW WEAPON: Hand Cannoneer',
    specialtyTitle: 'Black-Powder Bombardiers',
    specialtySummary: 'Free Hand Cannoneer squad firing explosive AoE gunpowder blasts!',
    specialtyRule: 'black_powder',
    startingPlayerUnits: ['hand_cannoneer'],
  },
  33: {
    specialtyTitle: 'Timber & Black Powder',
    specialtySummary: 'Hand Cannoneers & Trebuchets deal +25% explosive blast damage!',
    specialtyRule: 'black_powder',
    startingPlayerUnits: ['hand_cannoneer'],
  },
  34: {
    specialtyTitle: 'Elephant & Musket Line',
    specialtySummary: 'War Elephant shield-beast escorting a black-powder Cannoneer!',
    specialtyRule: 'elephant_stampede',
    startingPlayerUnits: ['war_elephant', 'hand_cannoneer'],
  },
  35: {
    specialtyTitle: 'Redoubt Artillery Duel',
    specialtySummary: 'Lady Rowena fields Ballistas & Longbows—shell them with Siege & Fire!',
    specialtyRule: 'greek_naphtha',
    startingPlayerUnits: ['hand_cannoneer'],
    startingEnemyUnits: ['ballista', 'archer'],
  },
  36: {
    specialtyTitle: 'Gilded Musket Volley',
    specialtySummary: '1.5x Warchest gold fuels non-stop Hand Cannoneers & Dragons!',
    specialtyRule: 'blitz_warchest',
    startingPlayerUnits: ['hand_cannoneer'],
  },
  37: {
    specialtyTitle: 'Steppe Dragon Riders',
    specialtySummary: 'Immediate mid-river clash of Fire Dragons & Heavy Knights!',
    specialtyRule: 'dragon_skies',
    startingPlayerUnits: ['dragon', 'knight'],
    startingEnemyUnits: ['dragon', 'knight'],
  },
  38: {
    specialtyTitle: 'Crag Firestorm Skies',
    specialtySummary: 'Arrow Rain & Sky Dragon Fury recharge faster over the crags!',
    specialtyRule: 'sky_volley',
    startingPlayerUnits: ['ballista'],
    startingEnemyUnits: ['dragon'],
  },
  39: {
    specialtyTitle: 'Blackwood Gun-Battery',
    specialtySummary: 'Free Ballista + Hand Cannoneer holding the deep pine narrows!',
    specialtyRule: 'black_powder',
    startingPlayerUnits: ['ballista', 'hand_cannoneer'],
  },
  40: {
    specialtyTitle: 'Khan’s Dragon & Beast Horde',
    specialtySummary: 'Baron Guiscard unleashes a Fire Dragon & War Elephant across the steppe!',
    specialtyRule: 'piercing_ballista',
    startingPlayerUnits: ['ballista', 'pikeman'],
    startingEnemyUnits: ['dragon', 'war_elephant'],
  },
  41: {
    specialtyTitle: 'Imperial Gunpowder Gate',
    specialtySummary: 'Twin Hand Cannoneers & black-powder blast bonus at the gate!',
    specialtyRule: 'black_powder',
    startingPlayerUnits: ['hand_cannoneer', 'pikeman'],
    startingEnemyUnits: ['hand_cannoneer'],
  },
  42: {
    specialtyTitle: 'Mirage Dragon Aerie',
    specialtySummary: 'Fire Dragons cost -20 Gold & soar +20% faster across Twin Fords!',
    specialtyRule: 'dragon_awakening',
    startingPlayerUnits: ['dragon'],
    startingEnemyUnits: ['dragon'],
  },
  43: {
    specialtyTitle: 'Canyon Naphtha Bombard',
    specialtySummary: 'Greek Fire & Cannoneers shatter Sheriff Fitzroy’s canyon towers!',
    specialtyRule: 'greek_naphtha',
    startingPlayerUnits: ['hand_cannoneer'],
    startingEnemyUnits: ['ballista'],
  },
  44: {
    specialtyTitle: 'Sovereign’s War-Beasts',
    specialtySummary: 'Armored War Elephant + Knight vanguard with 1.5x Warchest surge!',
    specialtyRule: 'elephant_stampede',
    startingPlayerUnits: ['war_elephant', 'knight'],
    startingEnemyUnits: ['war_elephant'],
  },
  45: {
    specialtyTitle: 'Twin-Dragon Iron Keep',
    specialtySummary: 'BOSS: Abbot Balthazar commands TWO Dread Dragons—bring Ballistas!',
    specialtyRule: 'piercing_ballista',
    startingPlayerUnits: ['ballista', 'dragon'],
    startingEnemyUnits: ['dragon', 'dragon'],
  },
  46: {
    specialtyTitle: 'Sherwood Dragonfire',
    specialtySummary: 'Fire Dragon vanguard + rapid Royal War-Horn charge fury!',
    specialtyRule: 'war_horn_fury',
    startingPlayerUnits: ['dragon'],
    startingEnemyUnits: ['ballista', 'knight'],
  },
  47: {
    specialtyTitle: 'Fjord Siege Armada',
    specialtySummary: 'War Elephant + Cannoneer assault up the Viking mountain pass!',
    specialtyRule: 'royal_trebuchets',
    startingPlayerUnits: ['war_elephant', 'hand_cannoneer'],
    startingEnemyUnits: ['dragon', 'pikeman'],
  },
  48: {
    specialtyTitle: 'Golden Horde Stampede',
    specialtySummary: '1.5x Warchest Blitz! Hold off Mongol Elephants & Dragons!',
    specialtyRule: 'blitz_warchest',
    startingPlayerUnits: ['ballista', 'hand_cannoneer'],
    startingEnemyUnits: ['war_elephant', 'dragon'],
  },
  49: {
    specialtyTitle: 'Cataphract & Drake Clash',
    specialtySummary: 'Fire Dragon + War Elephant vanguard vs Imperial Monks & Cannoneers!',
    specialtyRule: 'dragon_skies',
    startingPlayerUnits: ['dragon', 'war_elephant'],
    startingEnemyUnits: ['dragon', 'hand_cannoneer'],
  },
  50: {
    unlockBadge: 'FINAL BOSS: CLASH OF ELDER DRAGONS',
    specialtyTitle: 'Grand Dragon Armada',
    specialtySummary: 'Dragon + Elephant + Cannoneer vs the Emperor’s Twin-Dragon Citadel!',
    specialtyRule: 'dragon_awakening',
    startingPlayerUnits: ['dragon', 'war_elephant', 'hand_cannoneer'],
    startingEnemyUnits: ['dragon', 'dragon', 'war_elephant'],
  },
};

export function isUnitUnlockedForSpec(spec: SkirmishSpec, kind: UnitKind): boolean {
  if (spec.isTutorial) {
    return (
      kind === 'villager' ||
      kind === 'scout' ||
      kind === 'militia' ||
      kind === 'archer' ||
      kind === 'pikeman' ||
      kind === 'knight' ||
      kind === 'dragon'
    );
  }
  if (spec.isDailySiege) {
    return true;
  }
  if (!spec.campaignLevel) return true;
  const reqLv = UNITS[kind].campaignUnlockLevel ?? 1;
  return spec.campaignLevel >= reqLv;
}

export function getUnlockedRoyalAttacks(spec: SkirmishSpec): RoyalAttackSpec[] {
  if (spec.isTutorial) {
    return [ROYAL_ATTACKS.arrow_volley, ROYAL_ATTACKS.war_cry];
  }
  if (spec.isDailySiege) {
    return Object.values(ROYAL_ATTACKS) as RoyalAttackSpec[];
  }
  const lv = spec.campaignLevel ?? TOTAL_CAMPAIGN_LEVELS;
  return (Object.values(ROYAL_ATTACKS) as RoyalAttackSpec[]).filter((a) => lv >= a.unlockLevel);
}

export function getTutorialSpec(): SkirmishSpec {
  return {
    seed: hashString('pocket-empires:tutorial:v1:royal-training-ford'),
    dateKey: '2026-01-01',
    puzzleNumber: 0,
    mapName: 'Royal Training Ford',
    biome: 'sherwood',
    playerCiv: 'franks',
    enemyCiv: 'vikings',
    aiPersona: 'viking_jarl',
    aiLeaderName: 'Master Cedric',
    modifier: 'standard',
    parSec: 75,
    startingGoldBonus: 120,
    chokepointStyle: 'central_bridge',
    difficulty: 'standard',
    isTutorial: true,
    battleLimitSec: 240,
    tacticalHint: 'Follow the 5 quick glowing steps to train troops, build, test settings & smash the Keep!',
    specialtyTitle: '45s Training Siege',
    specialtySummary: 'Hands-on intro: train troops, build a camp, test speed/settings & command a Fire Dragon!',
    specialtyRule: 'dragon_awakening',
    unlockBadge: 'PROLOGUE: HANDS-ON TRAINING',
    startingPlayerUnits: ['archer', 'dragon'],
    startingEnemyUnits: [],
  };
}

const DAILY_SPECIALTIES: ReadonlyArray<{
  title: string;
  summary: string;
  rule: CampaignSpecialtyId;
  vanguard: UnitKind[];
}> = [
  {
    title: 'Dragonrider Decree',
    summary: 'Today’s Daily Siege hatches a live Fire Dragon at 0:00 (-20G Dragon cost)!',
    rule: 'dragon_awakening',
    vanguard: ['dragon'],
  },
  {
    title: 'Black-Powder Tempest',
    summary: 'Hand Cannoneers & Ballistas gain +20% range & splash power!',
    rule: 'black_powder',
    vanguard: ['hand_cannoneer', 'ballista'],
  },
  {
    title: 'Imperial Elephant Charge',
    summary: 'Armored War Elephant vanguard (+20% Elephant & Cavalry HP)!',
    rule: 'elephant_stampede',
    vanguard: ['war_elephant'],
  },
  {
    title: 'Royal Warchest Blitz',
    summary: '1.5x faster Royal Warchest supply & all 4 Royal Attacks unlocked!',
    rule: 'blitz_warchest',
    vanguard: ['knight', 'ballista'],
  },
  {
    title: 'Sky Volley Command',
    summary: 'Arrow Rain & Sky Dragon Fury recharge 4s faster (+1.0 Archer range)!',
    rule: 'sky_volley',
    vanguard: ['archer', 'dragon'],
  },
];

export function getTodayDailySiegeSpec(dateKey = todayDateKey()): SkirmishSpec {
  const base = generateDailySpec(dateKey);
  const pickIdx = Math.abs(hashString(`daily-specialty:${dateKey}`)) % DAILY_SPECIALTIES.length;
  const sp = DAILY_SPECIALTIES[pickIdx];
  return {
    ...base,
    isDailySiege: true,
    parSec: 88,
    battleLimitSec: 155,
    specialtyTitle: sp.title,
    specialtySummary: sp.summary,
    specialtyRule: sp.rule,
    unlockBadge: `GAME OF THE DAY · #${base.puzzleNumber}`,
    startingPlayerUnits: sp.vanguard,
    startingEnemyUnits: ['knight'],
  };
}
function difficultyForCampaignLevel(level: number): DifficultyId {
  if (level >= 41) return 'imperial';
  if (level >= 25) return 'veteran';
  return 'standard';
}

export function clampCampaignLevel(level: number): number {
  if (!Number.isFinite(level)) return 1;
  return Math.max(1, Math.min(TOTAL_CAMPAIGN_LEVELS, Math.round(level)));
}

export function getChapterForLevel(level: number): CampaignChapter {
  const clamped = clampCampaignLevel(level);
  const idx = Math.min(4, Math.floor((clamped - 1) / 10));
  return CAMPAIGN_CHAPTERS[idx];
}

export function getCampaignLevelSpec(level: number): SkirmishSpec {
  const clamped = clampCampaignLevel(level);
  const def = RAW_LEVELS[clamped - 1];
  const chapter = getChapterForLevel(clamped);
  const isBossLevel = clamped % 5 === 0;
  const padded = String(clamped).padStart(2, '0');
  const specConfig = LEVEL_SPECIALTIES[clamped];
  return {
    seed: hashString(`pocket-empires:campaign:v1:level:${clamped}:${def.mapName}`),
    dateKey: `2026-01-${String(((clamped - 1) % 28) + 1).padStart(2, '0')}`,
    puzzleNumber: clamped,
    mapName: def.mapName,
    biome: def.biome,
    playerCiv: def.playerCiv,
    enemyCiv: def.enemyCiv,
    aiPersona: def.aiPersona,
    aiLeaderName: def.aiLeaderName,
    modifier: def.modifier,
    parSec: def.parSec,
    startingGoldBonus: def.modifier === 'gold_fever' ? 35 : 0,
    chokepointStyle: def.chokepointStyle,
    difficulty: difficultyForCampaignLevel(clamped),
    campaignLevel: clamped,
    campaignChapter: chapter.id,
    isBossLevel,
    battleLimitSec: def.battleLimitSec,
    tacticalHint: def.tacticalHint,
    specialtyTitle: specConfig.specialtyTitle,
    specialtySummary: specConfig.specialtySummary,
    specialtyRule: specConfig.specialtyRule,
    unlockBadge: specConfig.unlockBadge,
    startingPlayerUnits: specConfig.startingPlayerUnits,
    startingEnemyUnits: specConfig.startingEnemyUnits,
    customPrompt: `Level ${padded} · ${def.mapName}`,
  };
}

export function getAllCampaignLevels(): SkirmishSpec[] {
  const list: SkirmishSpec[] = [];
  for (let lv = 1; lv <= TOTAL_CAMPAIGN_LEVELS; lv++) {
    list.push(getCampaignLevelSpec(lv));
  }
  return list;
}

export interface CampaignLevelRecord {
  level: number;
  crowns: 0 | 1 | 2 | 3;
  bestScore: number;
  bestTimeSec: number | null;
  plays: number;
  wins: number;
  grudgeActive?: boolean;
}

export interface CampaignProgress {
  version: number;
  unlockedLevel: number; // 1..50
  selectedLevel: number; // 1..50
  totalCrowns: number; // 0..150
  matchesPlayed: number;
  wins: number;
  levels: Record<number, CampaignLevelRecord>;
  tutorialCompleted?: boolean;
  dailyStreak?: number;
  lastDailyWinDate?: string | null;
  dailyCrownsByDate?: Record<string, 0 | 1 | 2 | 3>;
}

export function createEmptyCampaignProgress(): CampaignProgress {
  return {
    version: CAMPAIGN_SCHEMA_VERSION,
    unlockedLevel: 1,
    selectedLevel: 1,
    totalCrowns: 0,
    matchesPlayed: 0,
    wins: 0,
    levels: {},
    tutorialCompleted: false,
    dailyStreak: 0,
    lastDailyWinDate: null,
    dailyCrownsByDate: {},
  };
}

export function sanitizeCampaignProgress(raw: unknown): CampaignProgress {
  if (!raw || typeof raw !== 'object') return createEmptyCampaignProgress();
  const obj = raw as Partial<CampaignProgress>;
  const levels: Record<number, CampaignLevelRecord> = {};
  let totalCrowns = 0;
  let highestCleared = 0;

  if (obj.levels && typeof obj.levels === 'object') {
    for (const [key, val] of Object.entries(obj.levels)) {
      const lv = Number(key);
      if (!Number.isInteger(lv) || lv < 1 || lv > TOTAL_CAMPAIGN_LEVELS) continue;
      if (!val || typeof val !== 'object') continue;
      const rec = val as Partial<CampaignLevelRecord>;
      const crowns = (
        rec.crowns === 3 ? 3 : rec.crowns === 2 ? 2 : rec.crowns === 1 ? 1 : 0
      ) as 0 | 1 | 2 | 3;
      const wins =
        typeof rec.wins === 'number' && Number.isFinite(rec.wins) && rec.wins >= 0
          ? Math.floor(rec.wins)
          : crowns > 0
            ? 1
            : 0;
      const plays =
        typeof rec.plays === 'number' && Number.isFinite(rec.plays) && rec.plays >= wins
          ? Math.floor(rec.plays)
          : wins;
      const bestScore =
        typeof rec.bestScore === 'number' && Number.isFinite(rec.bestScore) && rec.bestScore >= 0
          ? Math.round(rec.bestScore)
          : 0;
      const bestTimeSec =
        typeof rec.bestTimeSec === 'number' &&
        Number.isFinite(rec.bestTimeSec) &&
        rec.bestTimeSec > 0
          ? Math.round(rec.bestTimeSec)
          : null;

      levels[lv] = {
        level: lv,
        crowns,
        bestScore,
        bestTimeSec,
        plays,
        wins,
        ...(rec.grudgeActive ? { grudgeActive: true } : {}),
      };
      totalCrowns += crowns;
      if (wins > 0 && lv > highestCleared) highestCleared = lv;
    }
  }

  const rawUnlocked =
    typeof obj.unlockedLevel === 'number' && Number.isFinite(obj.unlockedLevel)
      ? clampCampaignLevel(obj.unlockedLevel)
      : 1;
  const unlockedLevel = clampCampaignLevel(Math.max(rawUnlocked, highestCleared + 1));
  const rawSelected =
    typeof obj.selectedLevel === 'number' && Number.isFinite(obj.selectedLevel)
      ? clampCampaignLevel(obj.selectedLevel)
      : unlockedLevel;
  const selectedLevel = Math.min(unlockedLevel, rawSelected);

  const dailyCrownsByDate: Record<string, 0 | 1 | 2 | 3> = {};
  if (obj.dailyCrownsByDate && typeof obj.dailyCrownsByDate === 'object') {
    for (const [dk, cr] of Object.entries(obj.dailyCrownsByDate)) {
      if (/^\d{4}-\d{2}-\d{2}$/.test(dk) && (cr === 0 || cr === 1 || cr === 2 || cr === 3)) {
        dailyCrownsByDate[dk] = cr;
      }
    }
  }

  return {
    version: CAMPAIGN_SCHEMA_VERSION,
    unlockedLevel,
    selectedLevel,
    totalCrowns,
    matchesPlayed:
      typeof obj.matchesPlayed === 'number' &&
      Number.isFinite(obj.matchesPlayed) &&
      obj.matchesPlayed >= 0
        ? Math.floor(obj.matchesPlayed)
        : Object.values(levels).reduce((s, r) => s + r.plays, 0),
    wins:
      typeof obj.wins === 'number' && Number.isFinite(obj.wins) && obj.wins >= 0
        ? Math.floor(obj.wins)
        : Object.values(levels).reduce((s, r) => s + r.wins, 0),
    levels,
    tutorialCompleted: Boolean(obj.tutorialCompleted),
    dailyStreak:
      typeof obj.dailyStreak === 'number' && Number.isFinite(obj.dailyStreak) && obj.dailyStreak >= 0
        ? Math.floor(obj.dailyStreak)
        : 0,
    lastDailyWinDate:
      typeof obj.lastDailyWinDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(obj.lastDailyWinDate)
        ? obj.lastDailyWinDate
        : null,
    dailyCrownsByDate,
  };
}

export interface CampaignMatchOutcome {
  nextProgress: CampaignProgress;
  isNewBestCrowns: boolean;
  isNewBestTime: boolean;
  newlyUnlockedLevel: number | null;
  settledGrudge?: boolean;
}

export function recordCampaignResult(
  prev: CampaignProgress,
  levelInput: number,
  victory: boolean,
  crownsEarned: 0 | 1 | 2 | 3,
  timeSec: number,
  score: number,
): CampaignMatchOutcome {
  const safe = sanitizeCampaignProgress(prev);
  const level = clampCampaignLevel(levelInput);
  const existing: CampaignLevelRecord = safe.levels[level] ?? {
    level,
    crowns: 0,
    bestScore: 0,
    bestTimeSec: null,
    plays: 0,
    wins: 0,
  };

  const cleanTime = Math.max(1, Math.round(timeSec));
  const cleanScore = Math.max(0, Math.round(score));
  const effectiveCrowns = victory ? (Math.max(1, crownsEarned) as 1 | 2 | 3) : 0;

  const isNewBestCrowns = victory && effectiveCrowns > existing.crowns;
  const isNewBestTime =
    victory && (existing.bestTimeSec === null || cleanTime < existing.bestTimeSec);
  const settledGrudge = Boolean(victory && existing.grudgeActive);
  const bonusScore = settledGrudge ? cleanScore + 500 : cleanScore;

  const nextRec: CampaignLevelRecord = {
    level,
    crowns: Math.max(existing.crowns, effectiveCrowns) as 0 | 1 | 2 | 3,
    bestScore: Math.max(existing.bestScore, bonusScore),
    bestTimeSec: victory
      ? existing.bestTimeSec === null
        ? cleanTime
        : Math.min(existing.bestTimeSec, cleanTime)
      : existing.bestTimeSec,
    plays: existing.plays + 1,
    wins: existing.wins + (victory ? 1 : 0),
    ...(!victory ? { grudgeActive: true } : {}),
  };

  const nextLevels = {
    ...safe.levels,
    [level]: nextRec,
  };

  let totalCrowns = 0;
  for (const r of Object.values(nextLevels)) {
    totalCrowns += r.crowns;
  }

  const nextCandidateUnlock = victory
    ? clampCampaignLevel(Math.max(safe.unlockedLevel, level + 1))
    : safe.unlockedLevel;
  const newlyUnlockedLevel =
    nextCandidateUnlock > safe.unlockedLevel ? nextCandidateUnlock : null;

    return {
    nextProgress: {
      version: CAMPAIGN_SCHEMA_VERSION,
      unlockedLevel: nextCandidateUnlock,
      selectedLevel: victory ? Math.min(nextCandidateUnlock, clampCampaignLevel(level + 1)) : level,
      totalCrowns,
      matchesPlayed: safe.matchesPlayed + 1,
      wins: safe.wins + (victory ? 1 : 0),
      levels: nextLevels,
      tutorialCompleted: safe.tutorialCompleted,
      dailyStreak: safe.dailyStreak,
      lastDailyWinDate: safe.lastDailyWinDate,
      dailyCrownsByDate: safe.dailyCrownsByDate,
    },
    isNewBestCrowns,
    isNewBestTime,
    newlyUnlockedLevel,
    settledGrudge,
  };
}

export function getRivalEgoTaunt(
  spec: SkirmishSpec,
  victory: boolean,
  crowns: 0 | 1 | 2 | 3,
  timeSec: number,
  settledGrudge = false,
): string {
  const leader = spec.aiLeaderName || 'Rival Warlord';
  const fmt = (s: number) => {
    const r = Math.max(0, Math.round(s));
    return `${Math.floor(r / 60)}:${String(r % 60).padStart(2, '0')}`;
  };

  if (spec.isTutorial) {
    return victory
      ? 'Master Cedric salutes: "Sharp command! Now go put Jarl Haakon in his place on Level 1!"'
      : 'Master Cedric nods: "Shake it off and rally your vanguard again!"';
  }

  if (!victory) {
    if (spec.aiPersona === 'longbow_earl') {
      return `${leader} chuckles across the river: "Pinned down before you even reached my walls! Stick to herding sheep—or dare to try again?"`;
    }
    if (spec.aiPersona === 'knight_baron') {
      return `${leader} smirks from horseback: "You call THAT a siege?! My Knights trampled your Keep while you hesitated!"`;
    }
    if (spec.aiPersona === 'monk_abbot') {
      return `${leader} laughs softly: "WOLOLO! Even your own soldiers abandoned that slow command!"`;
    }
    return `${leader} laughs over your fallen Keep: "Too slow! This river belongs to me—don’t come back unless you want another beating!"`;
  }

  if (settledGrudge) {
    return `${leader} stares at their burning Keep in disbelief: "Impossible... you stormed back and shattered my entire defense in ${fmt(timeSec)}!"`;
  }

  if (crowns < 3) {
    return `${leader} scoffs in retreat: "You needed ${fmt(timeSec)} to beat me?! Barely a win—bet your pride can’t 3-Crown me under ${fmt(spec.parSec)}!"`;
  }

  return `${leader} retreats in shock: "Three Crowns in ${fmt(timeSec)}?! Nobody crosses my river that fast!"`;
}

function previousUtcDateKey(dateKey: string): string {
  const [y, m, d] = dateKey.split('-').map(Number);
  const dt = new Date(Date.UTC(y, (m ?? 1) - 1, d ?? 1));
  dt.setUTCDate(dt.getUTCDate() - 1);
  const yy = dt.getUTCFullYear();
  const mm = String(dt.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(dt.getUTCDate()).padStart(2, '0');
  return `${yy}-${mm}-${dd}`;
}

export function recordDailySiegeResult(
  prev: CampaignProgress,
  dateKey: string,
  victory: boolean,
  crownsEarned: 0 | 1 | 2 | 3,
): { nextProgress: CampaignProgress; isNewBestCrowns: boolean } {
  const safe = sanitizeCampaignProgress(prev);
  const prevCrowns = safe.dailyCrownsByDate?.[dateKey] ?? 0;
  const effectiveCrowns = victory ? (Math.max(1, crownsEarned) as 1 | 2 | 3) : 0;
  const bestCrowns = Math.max(prevCrowns, effectiveCrowns) as 0 | 1 | 2 | 3;

  let nextStreak = safe.dailyStreak ?? 0;
  let nextLastWin = safe.lastDailyWinDate ?? null;
  if (victory) {
    if (nextLastWin === dateKey) {
      nextStreak = Math.max(1, nextStreak);
    } else if (nextLastWin === previousUtcDateKey(dateKey)) {
      nextStreak = nextStreak + 1;
      nextLastWin = dateKey;
    } else {
      nextStreak = 1;
      nextLastWin = dateKey;
    }
  }

  return {
    nextProgress: {
      ...safe,
      matchesPlayed: safe.matchesPlayed + 1,
      wins: safe.wins + (victory ? 1 : 0),
      dailyStreak: nextStreak,
      lastDailyWinDate: nextLastWin,
      dailyCrownsByDate: {
        ...(safe.dailyCrownsByDate ?? {}),
        [dateKey]: bestCrowns,
      },
    },
    isNewBestCrowns: victory && effectiveCrowns > prevCrowns,
  };
}
