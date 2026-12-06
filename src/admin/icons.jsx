// Iconos de línea (lucide) de la administración: sin emoticonos.
import {
  LayoutDashboard, Workflow, ClipboardList, Cog, Boxes, Users, Bot, Droplets, Shuffle, History, ScanBarcode,
  MessageSquareText, Gauge, ScrollText, Briefcase, Activity, Cuboid, Wrench, Layers, Armchair, RectangleHorizontal, Library,
} from 'lucide-react';

export const TAB_ICON = {
  resumen: LayoutDashboard, auto: Workflow, pedidos: ClipboardList, plan: Cog, compras: Boxes, plantilla: Users,
  robots: Bot, madera: Droplets, mejoras: Shuffle, escenarios: History, trazabilidad: ScanBarcode,
  pregunta: MessageSquareText, sim: Gauge, registro: ScrollText,
};
export const SECTION_ICON = { general: Activity, ops: Briefcase, planta: Cuboid, tools: Wrench };

const PRODUCT_ICON = { tablon: Layers, silla: Armchair, mesa: RectangleHorizontal, estanteria: Library };

export function Ico({ as: C, size = 16, ...rest }) {
  return C ? <C size={size} strokeWidth={1.8} aria-hidden="true" className="lic" {...rest} /> : null;
}

export function ProductIcon({ id, size = 15 }) {
  return <Ico as={PRODUCT_ICON[id]} size={size} />;
}
