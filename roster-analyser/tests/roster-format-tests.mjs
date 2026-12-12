import assert from "node:assert/strict";
import { toReferenceMaster, rosterReader } from "../roster-format.mjs";
import { hydrateReferenceMaster } from "../master-store.mjs";
import { matchingDiagram, matchingKilometres } from "../scenario-model.mjs";
import { readMaster } from "../master-input.mjs";
import { editedJobReference } from "../roster-core.mjs";
const shift = (id, jobNumber, startTime, finishTime, kilometres, days) => ({
  id, jobNumber, startTime, finishTime,
  finishDayOffset: startTime === null ? null : Number(finishTime <= startTime), kilometres,
  ...(days ? {days} : {}),
});
const data = {
  schemaVersion:2,depot:"example",role:"driver",roster:"current",
  shifts:[
    shift("1-mon","1","06:00","14:00",10,[1]),
    shift("1-other","1","06:00","14:00",0,[2,3,4,5,6]),
    shift("1-sun","1","06:00","14:00",10),
    shift("1-distance","1",null,null,10),
  ],
  lines:[{lineNumber:1,days:Array.from({length:14},(_,dayIndex)=>dayIndex===0
    ? {dayIndex,status:"off"}
    : {dayIndex,shiftId:dayIndex%7===1 ? "1-mon" : dayIndex%7===0 ? "1-sun" : "1-other"})}],
};
assert.deepEqual(toReferenceMaster(data).masterRoster[1][1],{job:"1",start:"06:00",finish:"14:00"});
assert.equal(rosterReader(data).day(1,0).status,"off");
assert.equal(rosterReader(data).day(1,1).shift.kilometres,10);
assert.equal(rosterReader(data).day(1,2).shift.kilometres,0);
assert.ok(!JSON.stringify(data).includes("ignored-tag"));
assert.ok(!JSON.stringify(data).includes("provenance"));
const restored = hydrateReferenceMaster(toReferenceMaster(data));
assert.equal(matchingDiagram(restored,"1",1).rosteredKm,10);
assert.equal(matchingDiagram(restored,"1",2).rosteredKm,0);
assert.equal(matchingKilometres(restored,"1",0).rosteredKm,10);
assert.equal(editedJobReference(restored,{line:1,dayIndex:1},"1").start,"0600");
const local = await readMaster({name:"example.json",size:100,text:async()=>JSON.stringify(data)},"driver","example");
assert.equal(local.lines.size,1);
assert.equal(local.source,"local-upload");
await assert.rejects(()=>readMaster({name:"example.json",text:async()=>JSON.stringify(data)},"guard"),/different depot or role/);
const varied = structuredClone(data);
varied.roster = "defunct";
varied.shifts.push(
  shift("7-mon","7","03:03","10:33",null),
  shift("7-tue","7","03:07","10:37",null),
  shift("standby-night","SBY","22:00","06:00",0),
  shift("standby-day","SBY","05:00","13:00",null),
);
["7-mon","7-tue","standby-night","standby-day"].forEach((shiftId,i)=>{
  varied.lines[0].days[i+1] = {dayIndex:i+1,shiftId};
});
varied.lines.push({lineNumber:2,days:structuredClone(varied.lines[0].days)});
const reader = rosterReader(varied);
assert.notEqual(reader.day(1,1).shiftId,reader.day(1,2).shiftId);
assert.equal(reader.day(1,3).shift.finishDayOffset,1);
assert.equal(reader.day(1,4).shift.kilometres,null);
assert.equal(reader.day(2,3).shiftId,reader.day(1,3).shiftId);
const bad = structuredClone(data);bad.lines[0].days[1].shiftId="missing";
assert.throws(()=>rosterReader(bad),/Invalid shift assignment/);
const duplicate = structuredClone(data);duplicate.shifts.push(duplicate.shifts[0]);
assert.throws(()=>rosterReader(duplicate),/duplicate shift/);
const metadata = structuredClone(data);metadata.shifts[0].sourceFlag="ignored-tag";
assert.throws(()=>rosterReader(metadata),/Unexpected roster metadata/);
const unsafe = structuredClone(data);unsafe.depot="../outside";
assert.throws(()=>rosterReader(unsafe),/Unsupported two-array/);
const malformed = structuredClone(data);malformed.lines[0].days.pop();
assert.throws(()=>rosterReader(malformed),/14 days/);
console.log("PASS two-array rosters preserve assignments, day-specific distances, midnight finishes, aliases and unknowns; invalid references and metadata are rejected");
