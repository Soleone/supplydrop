import {
  Axe,
  Bomb,
  BookOpen,
  Droplets,
  Eye,
  Flame,
  Footprints,
  Ghost,
  Hand,
  Heart,
  HeartPulse,
  Hourglass,
  KeyRound,
  Lightbulb,
  type LucideIcon,
  Magnet,
  MoveRight,
  MoveUpRight,
  PackageOpen,
  Shield,
  Snowflake,
  Sparkles,
  Sword,
  Swords,
  TrendingUp,
} from "lucide-react";

// An ability's file names one of these. Any other, or none, shows as sparkles.
const icons: Record<string, LucideIcon> = {
  axe: Axe,
  bomb: Bomb,
  "book-open": BookOpen,
  droplets: Droplets,
  eye: Eye,
  flame: Flame,
  footprints: Footprints,
  ghost: Ghost,
  hand: Hand,
  heart: Heart,
  "heart-pulse": HeartPulse,
  hourglass: Hourglass,
  "key-round": KeyRound,
  lightbulb: Lightbulb,
  magnet: Magnet,
  "move-right": MoveRight,
  "move-up-right": MoveUpRight,
  "package-open": PackageOpen,
  shield: Shield,
  snowflake: Snowflake,
  sword: Sword,
  swords: Swords,
  "trending-up": TrendingUp,
};

export function AbilityIcon({ name = "", className }: { name?: string; className: string }) {
  const Icon = icons[name] ?? Sparkles;
  return <Icon className={className} />;
}
