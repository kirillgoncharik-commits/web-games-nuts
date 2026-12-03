import {MissionPressure,pressureCapacity,energyRules,isProjectileHit} from './session/mission-pressure';
import {createWorldState,worldSolids,worldReady,worldAbsorb,clearWorldTransient,type WorldRoomState} from './session/world-runtime';
import {combatBalance} from './session/difficulty';
import {RegulatorEncounter} from './boss';
import config from '../game.config.json' with {type:'json'};
import type {MissionEntry} from './session/campaign';
import {loadout} from './session/research';
import {characterProfile,type CharacterProfile}from'./session/profile';
import {hasEvent,shutter,cargoShutter,eventConfig,type EventPlan} from './session/events';
import {missions,type PlayableMissionId} from './session/missions';
import {createEnemy,suspendEnemy,type EnemyState} from './enemies';
import {CampaignScore} from './session/campaign-score';
import type {ScoreLedger} from './session/score-ledger';
export {rooms} from './room-data';
export type {RoomId,Rect,Point,EnemyDefinition,RoomDefinition} from './room-data';
export type {EnemyState} from './enemies';
import {rooms,type RoomId,type RoomDefinition} from './room-data';
export type Mode='mission'|'training';
export type RoomState={enemyContactMs:number;hpLost:number;energyLost:number;shieldUsed:boolean;world?:WorldRoomState;powerCircuit:'press'|'furnace';targetHp:number;terminal:boolean;enemies:EnemyState[];visited:boolean;containerUsed:boolean;repairUsed:boolean;cacheUsed:boolean;bufferUsed:boolean;brokenPanels:string[];route:'ground'|'service'|'press'|'archive'};
export type Result='victory'|'death';
const roomEntryFields = [
 'states','legacyScore','relayIntelCollected','relayRepairUsed','reactorCircuit','reactorRerouted',
 'cargoCircuit','cargoRerouted','objective','cellCollected','cellInstalled','archiveCarrierCollected',
 'archiveUploadPowered','dataUploaded','scoutedArchive','s05Accepted','e06Rewarded','abilityReadyAt','foundryRoute'
] as const;
export class MissionAttempt{
 readonly balance:ReturnType<typeof combatBalance>;
 readonly id=crypto.randomUUID();readonly missionId:PlayableMissionId;private harmEvent=0;
 current:RoomId;readonly profile:CharacterProfile;readonly entry:MissionEntry;
 readonly campaignScore?:CampaignScore;
 legacyScore:number;
 readonly pressure: MissionPressure | null;
 private roomEntry: {
  room: RoomId;
  side: 'left' | 'right';
  state: Pick<MissionAttempt, typeof roomEntryFields[number]>;
  time: number;
  energy: number;
  charges: Set<string>;
  score?: ReturnType<CampaignScore['checkpoint']>;
  trialScore?: ReturnType<ScoreLedger['checkpoint']>;
  boss: ReturnType<RegulatorEncounter['checkpoint']>;
 } | null = null;

 get entryEnergy(){return this.roomEntry?.energy??null;}
 radioLinksAtEntry(){
  const entry=this.roomEntry;
  return entry?.room==='YU05-C'?[...(entry.state.states['YU05-C']?.world?.ledger??[])]:null;
 }
 captureRoomEntry(side: 'left' | 'right') {
  if (!this.pressure) return;
  this.roomEntry = {
   room: this.current,
   side,
   state: structuredClone(Object.fromEntries(roomEntryFields.map(key => [key, this[key]]))) as Pick<MissionAttempt, typeof roomEntryFields[number]>,
   time: this.clock.now,
   energy: this.pressure.energy,
   charges: new Set(this.pressure.charges),
   score: this.campaignScore?.checkpoint(),
   trialScore: this.scoreLedger?.checkpoint(),
   boss: this.regulator.checkpoint()
  };
 }
 retryRoom() {
  const entry = this.roomEntry;
  if (!entry || !this.pressure?.retry()) return null;
  Object.assign(this, structuredClone(entry.state));
  this.current = entry.room;
  this.clock.now = entry.time;
  this.clock.clear();
  this.pressure.energy = entry.energy;
  this.pressure.charges = new Set(entry.charges);
  if(entry.score)this.campaignScore?.restore(entry.score);
  if(entry.trialScore)this.scoreLedger?.restore(entry.trialScore);
  this.regulator.restore(entry.boss);
  this.hurtUntil = this.damageFlashUntil = -1;
  this.lastDamageAbsorbed = this.lastDeathSaved = false;
  this.reason = '';
  return entry.side;
 }
 get score(){return this.legacyScore+(this.campaignScore?.total??0);}
 recordKill(enemy:EnemyState){this.campaignScore?.kill(enemy.id,enemy.kind);this.scoreLedger?.kill(enemy.id,enemy.kind);}
 recordPatrol(points:number){if(this.campaignScore)this.campaignScore.patrol('E06',points);else this.legacyScore+=points;}
 private recoverCache(id:string){
  if(this.campaignScore)this.campaignScore.cache(id,eventConfig.salvageScore);
  else this.legacyScore+=eventConfig.salvageScore;
  this.scoreLedger?.goal(id);
 }
 relayIntelCollected=false;relayRepairUsed=false;
 reactorCircuit:'cooling'|'isolation'='isolation';reactorRerouted=false;
 cargoCircuit:'conveyor'|'security'='security';cargoRerouted=false;objective=false;cellCollected=false;cellInstalled=false;archiveCarrierCollected=false;archiveUploadPowered=false;dataUploaded=false;scoutedArchive=false;s05Accepted=false;e06Rewarded=false;d4Used=false;lastDeathSaved=false;readonly regulator=new RegulatorEncounter();abilityReadyAt=0;foundryRoute:'service'|'press'|null=null;activeMs=0;hurtUntil=-1;damageFlashUntil=-1;lastDamageAbsorbed=false;
 result:Result|'abandoned'|null=null;reason='';tutorial=new Set<string>();clock=new SimulationClock();states:Partial<Record<RoomId,RoomState>>={};
 constructor(readonly mode:Mode,entry?:MissionEntry,readonly scoreLedger?:ScoreLedger,campaignScoring=mode==='mission'&&!scoreLedger,trialLives?:number){if(campaignScoring)this.campaignScore=new CampaignScore();this.entry=structuredClone(entry||{mission_id:'airlock',seed:0,build:loadout([]),max_hp:6,initial_hp:6,initial_score:0,event_plan:[]});this.missionId=this.entry.mission_id;this.pressure=mode==='mission'?new MissionPressure(pressureCapacity[this.missionId],this.entry.difficulty,trialLives):null;this.balance=combatBalance(this.missionId,this.entry.difficulty);this.current=mode==='training'?'T':missions[this.missionId].rooms[0];this.profile=characterProfile(this.entry.build.nodes,this.entry.build.active,this.entry.difficulty);this.legacyScore=this.entry.initial_score;
 if(campaignScoring&&this.entry.attachment==='accelerator')this.profile.projectileSpeed*=1.25;
 if(campaignScoring&&this.entry.attachment==='cycler')this.profile.shotsPerSecond*=1.15;
 if(this.entry.relay_leg==='B'&&this.entry.relay_support==='power'&&this.missionId==='cargo'&&hasEvent(this.eventPlan,'E01'))this.room('F').terminal=true;}
 get energy(){return this.pressure?.energy??100;}
 set energy(value:number){if(this.pressure)this.pressure.energy=Math.max(0,Math.min(this.pressure.capacity,value));}
 get energyCapacity(){return this.pressure?.capacity??100;}
 get energyPercent(){return Math.ceil(100*this.energy/this.energyCapacity);}
 recharge(fraction:number=energyRules.repair){return this.pressure?.restore(fraction)??0;}
 // Compatibility views for pre-battery saves and old QA fixtures; never an independent health pool.
 get maxHp(){return this.entry.max_hp;}
 get hp(){return Math.ceil(this.energy/this.energyCapacity*this.maxHp);}
 set hp(value:number){this.energy=value/this.maxHp*this.energyCapacity;}
 get bossHp(){return this.regulator.hp;}
 set bossHp(value:number){this.regulator.hp=value;}
 get bossElapsedMs(){return this.regulator.elapsedMs;}
 get build(){return this.entry.build;}
 get eventPlan():EventPlan{return this.entry.event_plan;}
 definition(id=this.current):RoomDefinition{const base=rooms[id],saved=this.states[id];if(base.world){const state=this.room(id);return{...base,solids:[...base.solids,...worldSolids(base.world,state.world!)]};}let solids=base.solids.filter(s=>(!s.id||!saved?.brokenPanels.includes(s.id))&&!(s.id==='archive-scout-screen'&&this.scoutedArchive));if(id==='B'&&hasEvent(this.eventPlan,'E02'))solids=[...solids,shutter];const cargoEvent=id==='F'&&hasEvent(this.eventPlan,'E01');if(cargoEvent&&!saved?.terminal)solids=[...solids,cargoShutter];let terminal=base.terminal,terminalKind=base.terminalKind;if(id==='F'&&!cargoEvent){terminal=undefined;terminalKind=undefined;}let next=base.next,previous=base.previous;if(id==='M3F')next=saved?.route==='press'?'M3C':saved?.route==='service'?'M3B':undefined;if(id==='M3K')previous=this.room('M3F').route==='press'?'M3J':'M3H';if(id==='M4C'&&!this.dataUploaded)next=undefined;const hazards=base.hazards?.filter(h=>h.kind!=='heat'||this.missionId==='reactor'||id==='M3E'||hasEvent(this.eventPlan,'E04')).map(h=>id==='M3E'?{...h,enabled:(saved?.powerCircuit||'press')===(h.kind==='press'?'press':'furnace')}:id==='M5I'?{...h,enabled:this.reactorRerouted&&this.reactorCircuit==='isolation'}:h);const cache=id==='M5B'&&!hasEvent(this.eventPlan,'E06')?undefined:base.cache;if(previous&&!missions[this.missionId].rooms.includes(previous))previous=undefined;if(next&&!missions[this.missionId].rooms.includes(next))next=undefined;const conveyor=base.conveyor?{...base.conveyor,enabled:this.cargoRerouted&&this.cargoCircuit==='conveyor'}:undefined;return{...base,solids,hazards,conveyor,cache,terminal,terminalKind,next,previous};}
 chooseContainer(choice:'repair'|'salvage'){const hasChoice=hasEvent(this.eventPlan,'E03');if(this.mode!=='mission'||this.missionId!=='airlock'||this.current!=='B'||this.room('B').containerUsed||(choice==='salvage'&&!hasChoice))return false;if(choice==='repair'&&!this.claimRepair('R01'))return false;this.room('B').containerUsed=true;if(choice==='salvage'){this.recoverCache('optional:E03');}return true;}
 collectRelayIntel(){if(this.mode!=='mission'||this.missionId!=='airlock'||this.current!=='B'||this.entry.relay_template!=='relay_airlock_cargo_v1'||this.entry.relay_leg!=='A'||this.relayIntelCollected)return false;this.relayIntelCollected=true;this.scoreLedger?.goal('relay:intel');return true;}
 claimRelayRepair(){if(this.mode!=='mission'||this.missionId!=='cargo'||this.current!=='F'||this.entry.relay_template!=='relay_airlock_cargo_v1'||this.entry.relay_leg!=='B'||this.entry.relay_support!=='repair'||!this.cellCollected||this.relayRepairUsed||this.energy>=this.energyCapacity)return false;if(this.recharge()<=0)return false;this.relayRepairUsed=true;return true;}
 cacheReady(){const def=this.definition();return this.mode==='mission'&&Boolean(def.cache)&&!this.room().cacheUsed&&(this.current!=='M4B'||this.combatRemaining()===0);}
 collectArchiveCarrier(){if(this.mode!=='mission'||this.missionId!=='archive'||!this.definition().dataCarrier||this.archiveCarrierCollected)return false;this.archiveCarrierCollected=true;return true;}
 connectArchivePower(){if(this.mode!=='mission'||this.missionId!=='archive'||this.current!=='M4G'||!this.archiveCarrierCollected||this.combatRemaining()>0||this.room().terminal)return false;this.archiveUploadPowered=true;this.room().terminal=true;return true;}
 enemyTelegraphScale(){return this.missionId==='archive'&&this.scoutedArchive?1.5:1;}
 chooseCache(choice:'salvage'|'scout'|'health'|'challenge'){const def=this.definition(),state=this.room();if(!this.cacheReady())return false;const hasBeacon=def.id==='M4B'&&hasEvent(this.eventPlan,'E05'),hasPatrol=def.id==='M5B'&&hasEvent(this.eventPlan,'E06');if(choice==='salvage'){if(hasBeacon||hasPatrol)return false;this.recoverCache('cache:'+def.id);}else if(choice==='scout'){if(!hasBeacon)return false;this.scoutedArchive=true;}else if(choice==='health'){if(!hasBeacon||this.energy>=this.energyCapacity)return false;if(this.recharge(energyRules.smallRepair)<=0)return false;}else{if(!hasPatrol)return false;this.s05Accepted=true;state.enemies.push(createEnemy({id:'m5b-e06-ram',kind:'walker',preset:'ram_charge',x:552,y:305,end:{x:576,y:305},activateX:500,first:true,charge:{min:500,max:592}}));}state.cacheUsed=true;return true;}
 toggleReactorPower(){if(this.mode!=='mission'||this.missionId!=='reactor'||this.current!=='M5H')return false;this.reactorCircuit=this.reactorCircuit==='isolation'?'cooling':'isolation';this.reactorRerouted=true;return true;}
 toggleCargoPower(){if(this.mode!=='mission'||this.missionId!=='cargo'||this.current!=='M2C')return false;this.cargoCircuit=this.cargoCircuit==='security'?'conveyor':'security';this.cargoRerouted=true;return true;}
 toggleFoundryPower(){if(this.current!=='M3E'||!this.definition().powerSwitch)return false;const saved=this.room();saved.powerCircuit=saved.powerCircuit==='press'?'furnace':'press';return true;}
 chooseFoundryRoute(route:'service'|'press'){if(this.mode!=='mission'||this.missionId!=='foundry'||this.current!=='M3F'||!this.room('M3F').terminal||this.room('M3F').route!=='ground')return false;this.room('M3F').route=route;this.foundryRoute=route;return true;}
 claimRepair(slot:'R01'|'R02'|'R03'|'R04'|'R05'){const required=this.missionId==='airlock'?'R01':this.missionId==='cargo'?'R02':this.missionId==='foundry'?'R03':this.missionId==='archive'?'R04':this.missionId==='reactor'?'R05':null;if(this.mode!=='mission'||slot!==required||this.energy>=this.energyCapacity||slot==='R02'&&!this.cellCollected||slot==='R04'&&!this.dataUploaded)return false;const roomId=slot==='R01'?'B':slot==='R02'?'M2E':slot==='R03'?'M3K':slot==='R04'?'M4C':'M5C',state=this.room(roomId),def=rooms[roomId];if(this.current!==roomId||!def.repair&&slot!=='R01'||state.repairUsed)return false;if(this.recharge()<=0)return false;state.repairUsed=true;state.containerUsed=true;return true;}
 room(id=this.current):RoomState{return this.states[id]||=( {enemyContactMs:0,hpLost:0,energyLost:0,shieldUsed:false,powerCircuit:'press',world:rooms[id].world?createWorldState(id,rooms[id].world!):undefined,targetHp:rooms[id].target?3:0,terminal:false,visited:false,containerUsed:false,repairUsed:false,cacheUsed:false,bufferUsed:false,brokenPanels:[],route:'ground',enemies:rooms[id].enemies.map(createEnemy)} );}
 enemyPowered(enemy?:EnemyState){if(this.current==='M5I'&&enemy?.id==='m5i-turret')return this.reactorRerouted&&this.reactorCircuit==='cooling';if(this.current==='M2D'&&enemy?.id==='m2d-routed-turret')return this.cargoRerouted&&this.cargoCircuit==='security';if(this.current==='F'&&enemy?.id==='f-event-turret'){if(this.entry.relay_leg==='B'&&this.entry.relay_support==='power')return false;return hasEvent(this.eventPlan,'E01')&&this.room().terminal;}return true;}
 /** Every powered live enemy counts, including one that has not detected Mira yet. */
 combatRemaining(){return this.mode==='training'?0:this.room().enemies.filter(enemy=>enemy.hp>0&&this.enemyPowered(enemy)).length+(this.definition().boss&&this.bossHp>0?1:0);}
 terminalReady(){const d=this.definition(),saved=this.room();if(d.world&&!worldReady(d.world,saved.world!))return false;if(!d.terminal||saved.terminal||this.combatRemaining()>0&&d.terminalKind!=='restore')return false;if(d.id==='G'&&this.missionId==='cargo')return this.cellInstalled;if(d.id==='M4D'&&this.missionId==='archive')return this.dataUploaded;if(d.id==='M4G')return this.archiveCarrierCollected;if(d.terminalKind==='data')return this.archiveCarrierCollected&&this.archiveUploadPowered;return d.terminalKind==='power'||d.terminalKind==='training'?saved.targetHp<=0:d.terminalKind==='install'?this.cellCollected:d.terminalKind==='restore'?hasEvent(this.eventPlan,'E01'):true;}
 forwardExitOpen(){
  if(this.combatRemaining()>0)return false;
  const def=this.definition(),saved=this.room();
  if(def.world)return worldReady(def.world,saved.world!)&&(!def.terminal||saved.terminal);
  if(def.id==='G'&&this.missionId==='cargo')return this.cellInstalled&&saved.terminal;
  if(def.id==='M4D'&&this.missionId==='archive')return this.dataUploaded&&saved.terminal;
  if(def.id==='M4E')return this.archiveCarrierCollected;
  if(def.id==='M4G')return this.archiveUploadPowered&&saved.terminal;
  if(def.id==='M5H')return this.reactorRerouted;
  if(def.id==='M2C')return this.cargoRerouted;
  if(def.id==='M2E')return this.cellInstalled&&saved.terminal;
  if(!def.next)return saved.terminal&&(this.mode==='training'||this.objective);
  if(def.id==='A'||def.id==='M5A')return saved.terminal;
  if(def.id==='F')return this.cellCollected;
  if(def.id==='M3F')return Boolean(def.next)&&saved.terminal;
  if(def.id==='M3K')return saved.terminal;
  if(def.id==='M4C')return this.dataUploaded;
  return true;
 }
 suspend(){clearWorldTransient(this.room().world);for(const enemy of this.room().enemies)suspendEnemy(enemy);}
 breakPanel(id:string){const saved=this.room();if(!saved.brokenPanels.includes(id))saved.brokenPanels.push(id);}
 damage(now:number,reason:string){
  this.lastDamageAbsorbed=false;this.lastDeathSaved=false;if(this.mode==='training'||this.result||this.energy<=0||now<this.hurtUntil)return false;
  this.hurtUntil=now+config.initial_balance.hurt_invulnerability_seconds*1000;
  if(isProjectileHit(reason)&&this.build.nodes.includes('D1')&&!this.room().shieldUsed){this.room().shieldUsed=true;this.lastDamageAbsorbed=true;return true;}
  if(this.build.buffer&&!this.room().bufferUsed){this.room().bufferUsed=true;this.lastDamageAbsorbed=true;return true;}
  if(worldAbsorb(this.room().world)){this.lastDamageAbsorbed=true;return true;}
  const spent=this.pressure?.spendHit(reason)??0;
  if(this.energy===0&&this.build.deathSave&&!this.d4Used){
   this.d4Used=true;this.lastDeathSaved=true;this.energy=this.energyCapacity*energyRules.reserve;
  }
  if(spent>0){this.room().energyLost+=spent;this.room().hpLost+=spent;this.damageFlashUntil=now+130;this.scoreLedger?.harm(`accepted-hit-${this.harmEvent++}`);}
  this.reason=reason;return true;
 }
 finish(result:Result|'abandoned'){if(this.result)return false;this.pressure?.leaveRoom(result);if(result==='victory')this.campaignScore?.room(this.current);this.campaignScore?.finish(result);this.result=result;return true;}
}
// Render rate never changes simulation steps; long frames are admitted as bounded work.
export class SimulationClock{
  now=0;private accumulator=0;
  advance(delta:number,step:(ms:number)=>boolean|void){
    this.accumulator+=Math.max(0,Math.min(delta,250));
    let count=0;
    while(this.accumulator+1e-6>=1000/60 && count<15){this.accumulator-=1000/60;this.now+=1000/60;count++;if(step(1000/60)===false){this.accumulator=0;break;}}
    return count;
  }
  clear(){this.accumulator=0;}
}
