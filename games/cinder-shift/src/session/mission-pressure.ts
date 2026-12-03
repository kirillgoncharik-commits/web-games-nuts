import type {RoomId} from '../room-data';
import type {Difficulty} from './difficulty';
import type {PlayableMissionId} from './missions';

// Fractions of the full battery, shared by combat, tuning and challenge hashes.
export const energyRules = { projectileHit: 0.85, contactHit: 0.20, heavyHit: 0.40, repair: 1 / 3, smallRepair: 1 / 6, reserve: 0.25 } as const;
export const isProjectileHit = (source: string) => source.endsWith('-shot');
export function hitEnergyFraction(source: string) {
 if (isProjectileHit(source)) return energyRules.projectileHit;
 return ['press', 'regulator-beam', 'regulator-contact', 'world-traction', 'world-scan'].includes(source)
  ? energyRules.heavyHit : energyRules.contactHit;
}

export const pressurePresets = {
 easy: { lives: 3, drain: 1, volley: 0.5, charge: 0.35 },
 hard: { lives: 2, drain: 1.12, volley: 0.55, charge: 0.30 },
 nightmare: { lives: 1, drain: 1.25, volley: 0.65, charge: 0.25 }
} as const;

export const pressureStations: Partial<Record<string, {group: string; x: number; y: number}>> = {
 M1A: {group: 'airlock-service', x: 282, y: 256},
 E: {group: 'cargo-shelf', x: 300, y: 256},
 M2D: {group: 'cargo-conveyor', x: 300, y: 256},
 M3F: {group: 'foundry-isolation', x: 80, y: 320},
 M3G: {group: 'foundry-fork', x: 100, y: 320},
 M3I: {group: 'foundry-fork', x: 100, y: 320},
 M4B: {group: 'archive-scout', x: 90, y: 320},
 M4H: {group: 'archive-security', x: 100, y: 320},
 M5B: {group: 'reactor-heat', x: 86, y: 320},
 M5C: {group: 'reactor-core', x: 90, y: 320},
 'SW01-B': {group: 'SW01', x: 44, y: 320},
 'SW02-B': {group: 'SW02', x: 44, y: 320},
 'SW03-B': {group: 'SW03', x: 44, y: 320},
 'SW04-B': {group: 'SW04', x: 44, y: 320},
 'SW05-B': {group: 'SW05', x: 44, y: 320},
 'YU01-B': {group: 'YU01', x: 44, y: 320},
 'YU02-B': {group: 'YU02', x: 44, y: 320},
 'YU02-D': {group: 'YU02-relay', x: 44, y: 320},
 'YU03-B': {group: 'YU03', x: 44, y: 320},
 'YU03-D': {group: 'YU03-substation', x: 44, y: 320},
 'YU04-B': {group: 'YU04', x: 44, y: 320},
 'YU05-B': {group: 'YU05', x: 44, y: 320}
};

export const pressureCapacity = {
 airlock: 95, cargo: 115, foundry: 100, archive: 110, reactor: 155,
 SW01: 100, SW02: 95, SW03: 105, SW04: 130, SW05: 135,
 YU01: 115, YU02: 115, YU03: 130, YU04: 140, YU05: 140
} satisfies Record<PlayableMissionId, number>;

export type PressureSegment = {
 room: RoomId;
 activeMs: number;
 energyIn: number;
 energyOut: number;
 minEnergy: number;
 volleys: number;
 chargedVolleys: number;
 gained: number;
 clipped: number;
 damage: number;
 exit: 'transfer' | 'victory' | 'death' | 'abandoned' | null;
};

export class MissionPressure {
 energy: number;
 lives: number;
 deaths = 0;
 timeSpent = 0;
 fireSpent = 0;
 damageSpent = 0;
 volleyCount = 0;
 chargedVolleyCount = 0;
 chargeGained = 0;
 chargeClipped = 0;
 charges = new Set<string>();
 waitingForRetry = false;
 readonly segments: PressureSegment[] = [];
 private segment: PressureSegment | null = null;
 readonly preset: typeof pressurePresets[Difficulty];

 constructor(readonly capacity: number, difficulty: Difficulty = 'easy', lives?: number) {
  this.preset = pressurePresets[difficulty];
  this.lives = lives ?? this.preset.lives;
  this.energy = capacity;
 }

 enterRoom(room: RoomId) {
  this.segment = {room,activeMs:0,energyIn:this.energy,energyOut:this.energy,minEnergy:this.energy,
   volleys:0,chargedVolleys:0,gained:0,clipped:0,damage:0,exit:null};
  this.segments.push(this.segment);
 }

 leaveRoom(exit: NonNullable<PressureSegment['exit']>) {
  if(!this.segment)return;
  this.segment.energyOut=this.energy;
  this.segment.exit=exit;
  this.segment=null;
 }

 spendTime(ms: number) {
  if(this.waitingForRetry || this.lives===0 || !Number.isFinite(ms) || ms<=0)return;
  if(this.segment)this.segment.activeMs+=ms;
  this.timeSpent += this.spend(this.preset.drain * ms / 1000);
 }
 spendVolley(charged = false) {
  if(this.waitingForRetry || this.lives===0 || this.energy<=0)return;
  this.volleyCount++;
  if(charged)this.chargedVolleyCount++;
  if(this.segment){
   this.segment.volleys++;
   if(charged)this.segment.chargedVolleys++;
  }
  this.fireSpent += this.spend(this.preset.volley * (charged ? 3 : 1));
 }
 spendHit(source: string) {
  if(this.waitingForRetry || this.lives===0 || this.energy<=0)return 0;
  const spent=this.spend(this.capacity*hitEnergyFraction(source));
  this.damageSpent+=spent;
  if(this.segment)this.segment.damage+=spent;
  return spent;
 }
 restore(fraction: number) {
  if(this.waitingForRetry || this.lives===0 || this.energy<=0 || !Number.isFinite(fraction) || fraction<=0)return 0;
  const requested=this.capacity*fraction;
  const gained=Math.min(this.capacity-this.energy,requested);
  if(gained<=0)return 0;
  const clipped=requested-gained;
  this.energy+=gained;
  this.chargeGained+=gained;
  this.chargeClipped+=clipped;
  if(this.segment){
   this.segment.energyOut=this.energy;
   this.segment.gained+=gained;
   this.segment.clipped+=clipped;
  }
  return gained;
 }
 private spend(amount: number) {
  const spent = Math.min(this.energy, amount);
  this.energy -= spent;
  if(this.segment){
   this.segment.energyOut=this.energy;
   this.segment.minEnergy=Math.min(this.segment.minEnergy,this.energy);
  }
  return spent;
 }

 charge(group: string) {
  if (this.charges.has(group) || this.energy <= 0 || this.energy >= this.capacity || this.waitingForRetry) return 0;
  const gained = Math.min(this.capacity - this.energy, this.capacity * this.preset.charge);
  this.energy += gained;
  this.chargeGained += gained;
  const clipped=this.capacity*this.preset.charge-gained;
  this.chargeClipped+=clipped;
  if(this.segment){
   this.segment.energyOut=this.energy;
   this.segment.gained+=gained;
   this.segment.clipped+=clipped;
  }
  this.charges.add(group);
  return gained;
 }

 loseLife() {
  if (this.waitingForRetry || this.lives === 0) return;
  this.energy=0;
  this.leaveRoom('death');
  this.deaths++;
  this.lives--;
  this.waitingForRetry = this.lives > 0;
 }

 retry() {
  if (!this.waitingForRetry) return false;
  this.waitingForRetry = false;
  return true;
 }
}
