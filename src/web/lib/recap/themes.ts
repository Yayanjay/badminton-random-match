import type { RecapStyleId } from '$shared/recap/types';

export interface RecapStyleMeta {
  id: RecapStyleId;
  labelKey:
    | 'recap.style.noir_volt'
    | 'recap.style.blaze_heat'
    | 'recap.style.aqua_glass'
    | 'recap.style.broadcast_card';
  swatchBg: string;
  swatchAccent: string;
}

export const RECAP_STYLES: readonly RecapStyleMeta[] = [
  {
    id: 'noir_volt',
    labelKey: 'recap.style.noir_volt',
    swatchBg: 'linear-gradient(135deg, #06080B 55%, #CCFF00 100%)',
    swatchAccent: '#CCFF00',
  },
  {
    id: 'blaze_heat',
    labelKey: 'recap.style.blaze_heat',
    swatchBg: 'linear-gradient(135deg, #D91600 0%, #FF4500 50%, #FF8C00 100%)',
    swatchAccent: '#FF6B00',
  },
  {
    id: 'aqua_glass',
    labelKey: 'recap.style.aqua_glass',
    swatchBg: 'linear-gradient(135deg, #0B3B59 0%, #38BDF8 65%, #BEF264 100%)',
    swatchAccent: '#7DD3FC',
  },
  {
    id: 'broadcast_card',
    labelKey: 'recap.style.broadcast_card',
    swatchBg: 'linear-gradient(135deg, #F6F5F0 52%, #0B0F17 52%, #2563EB 100%)',
    swatchAccent: '#2563EB',
  },
];
