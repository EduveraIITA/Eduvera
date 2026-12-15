import type { Icon } from 'phosphor-react-native';
import { ArchiveIcon } from 'phosphor-react-native/src/icons/Archive';
import { ArmchairIcon } from 'phosphor-react-native/src/icons/Armchair';
import { BedIcon } from 'phosphor-react-native/src/icons/Bed';
import { BooksIcon } from 'phosphor-react-native/src/icons/Books';
import { BriefcaseIcon } from 'phosphor-react-native/src/icons/Briefcase';
import { BuildingsIcon } from 'phosphor-react-native/src/icons/Buildings';
import { CarIcon } from 'phosphor-react-native/src/icons/Car';
import { ChalkboardIcon } from 'phosphor-react-native/src/icons/Chalkboard';
import { ChairIcon } from 'phosphor-react-native/src/icons/Chair';
import { DeskIcon } from 'phosphor-react-native/src/icons/Desk';
import { DesktopTowerIcon } from 'phosphor-react-native/src/icons/DesktopTower';
import { DoorOpenIcon } from 'phosphor-react-native/src/icons/DoorOpen';
import { DropIcon } from 'phosphor-react-native/src/icons/Drop';
import { FireExtinguisherIcon } from 'phosphor-react-native/src/icons/FireExtinguisher';
import { FirstAidIcon } from 'phosphor-react-native/src/icons/FirstAid';
import { FlaskIcon } from 'phosphor-react-native/src/icons/Flask';
import { FlowerIcon } from 'phosphor-react-native/src/icons/Flower';
import { ForkKnifeIcon } from 'phosphor-react-native/src/icons/ForkKnife';
import { GraduationCapIcon } from 'phosphor-react-native/src/icons/GraduationCap';
import { LampIcon } from 'phosphor-react-native/src/icons/Lamp';
import { MonitorIcon } from 'phosphor-react-native/src/icons/Monitor';
import { PathIcon } from 'phosphor-react-native/src/icons/Path';
import { PlantIcon } from 'phosphor-react-native/src/icons/Plant';
import { PresentationChartIcon } from 'phosphor-react-native/src/icons/PresentationChart';
import { PrinterIcon } from 'phosphor-react-native/src/icons/Printer';
import { RoadHorizonIcon } from 'phosphor-react-native/src/icons/RoadHorizon';
import { SoccerBallIcon } from 'phosphor-react-native/src/icons/SoccerBall';
import { SquareIcon } from 'phosphor-react-native/src/icons/Square';
import { TableIcon } from 'phosphor-react-native/src/icons/Table';
import { ToiletIcon } from 'phosphor-react-native/src/icons/Toilet';
import { TreeEvergreenIcon } from 'phosphor-react-native/src/icons/TreeEvergreen';
import { TreeIcon } from 'phosphor-react-native/src/icons/Tree';
import { TreePalmIcon } from 'phosphor-react-native/src/icons/TreePalm';
import { WallIcon } from 'phosphor-react-native/src/icons/Wall';
import { WavesIcon } from 'phosphor-react-native/src/icons/Waves';
import type { CampusSceneAsset } from '../../../../packages/contracts/src/campus-scenes/sceneAssets';
import { useTheme } from '../../ui/theme';

const assetIcons: Partial<Record<CampusSceneAsset['key'], Icon>> = {
  academic: GraduationCapIcon, library: BooksIcon, administration: BriefcaseIcon, laboratory: FlaskIcon,
  auditorium: PresentationChartIcon, residence: BedIcon, dining: ForkKnifeIcon, parking: CarIcon,
  sports: SoccerBallIcon, gate: DoorOpenIcon, boundary_wall: WallIcon, paving: PathIcon,
  tree_broadleaf: TreeIcon, tree_palm: TreePalmIcon, tree_conifer: TreeEvergreenIcon, tree_columnar: TreeIcon,
  shrub: PlantIcon, flower_bed: FlowerIcon, grass: PlantIcon, water: WavesIcon, water_point: DropIcon,
  bench: ArmchairIcon, lamp: LampIcon, equipment: ArchiveIcon,
  desk: DeskIcon, chair: ChairIcon, computer: MonitorIcon, meeting_table: TableIcon, cabinet: ArchiveIcon,
  server_rack: DesktopTowerIcon, printer: PrinterIcon, fire_extinguisher: FireExtinguisherIcon, first_aid: FirstAidIcon,
  toilet: ToiletIcon, washbasin: DropIcon, door: DoorOpenIcon, window: SquareIcon, projector: PresentationChartIcon,
  whiteboard: ChalkboardIcon,
};

const kindIcons: Record<CampusSceneAsset['kind'], Icon> = {
  building: BuildingsIcon, room: SquareIcon, road: RoadHorizonIcon, path: PathIcon,
  surface: SquareIcon, fixture: ArchiveIcon, tree: TreeIcon,
};

export function CampusLayoutAssetIcon({ preset, size = 20, color }: { preset: CampusSceneAsset; size?: number; color?: string }) {
  const { colors } = useTheme();
  const Glyph = preset.key === 'paving' && preset.kind === 'surface'
    ? SquareIcon : assetIcons[preset.key] ?? kindIcons[preset.kind];
  return <Glyph size={size} color={color ?? colors.link} weight="regular" />;
}
