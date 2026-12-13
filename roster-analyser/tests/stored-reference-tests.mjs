import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { toReferenceMaster } from "../roster-format.mjs";
import { hydrateReferenceMaster } from "../master-store.mjs";
import { matchingDiagram } from "../scenario-model.mjs";
import { isZeroKilometreDuty } from "../diagram-kilometres.mjs";

const catalogue = JSON.parse(await readFile(new URL("../data/masters/index.json",import.meta.url)));
assert.equal(catalogue.referenceMasters.length,52);
const keys = new Set();
let diagramDays=0,extraDiagrams=0;
for (const entry of catalogue.referenceMasters) {
  const key = `${entry.depot}:${entry.role}:${entry.roster}`;
  assert.ok(!keys.has(key)); keys.add(key);
  assert.match(entry.path,/^rosters\/[a-z0-9-]+\.json$/);
  const data=JSON.parse(await readFile(new URL("../data/masters/"+entry.path,import.meta.url)));
  assert.deepEqual([data.depot,data.role,data.roster],[entry.depot,entry.role,entry.roster]);
  const master=hydrateReferenceMaster(toReferenceMaster(data));
  assert.equal(master.lines.size,data.lines.length);
  if(entry.role==="driver" && entry.roster==="defunct") {
    if(entry.depot!=="auburn") assert.ok(data.shifts.every(shift=>shift.kilometres===null));
    else {
      const numbered=data.shifts.filter(shift=>shift.days && /^\d+$/.test(shift.jobNumber));
      assert.equal(numbered.length,149);
      assert.ok(numbered.every(shift=>Number.isFinite(shift.kilometres)));
      assert.equal(matchingDiagram(master,"11",1).rosteredKm,0);
      assert.equal(matchingDiagram(master,"4020",0).rosteredKm,187.091);
      assert.equal(matchingDiagram(master,"2007",5).finish,"1005");
      assert.equal(matchingDiagram(master,"3025",6).rosteredKm,191.762);
      assert.equal(matchingDiagram(master,"3026",6).rosteredKm,160.483);
      assert.equal(matchingDiagram(master,"3027",6).rosteredKm,0);
      assert.equal(matchingDiagram(master,"3028",6).finish,"0630");
      assert.ok(matchingDiagram(master,"23",1));
      assert.equal(matchingDiagram(master,"23",2),null);
    }
  }
  if(entry.role==="driver" && entry.roster==="current") {
    const assigned=new Set(data.lines.flatMap(line=>line.days.map(day=>day.shiftId)));
    for(const shift of data.shifts.filter(item=>item.days)) {
      assert.ok(Number.isFinite(shift.kilometres));
      if(!assigned.has(shift.id))extraDiagrams++;
      for(const day of shift.days) {
        const reference=matchingDiagram(master,shift.jobNumber,day);
        assert.equal(reference.start,shift.startTime.replace(":",""));
        assert.equal(reference.finish,shift.finishTime.replace(":",""));
        assert.equal(reference.rosteredKm,shift.kilometres); diagramDays++;
      }
    }
  }
}
for(const depot of catalogue.depots)for(const role of ["guard","driver"])for(const roster of ["current","defunct"])
  assert.ok(keys.has(`${depot.id}:${role}:${roster}`));
assert.equal(diagramDays,4614);
assert.ok(extraDiagrams>0,"Unused PDF diagrams must remain available.");
for(const job of ["SBDBLA1","SBDCEN13","SBDFMC6","SBDASY1"])assert.equal(isZeroKilometreDuty(job),true);
for(const job of ["RR","RR1","05RR","05.RR","ASYRR01"]) {
  assert.equal(isZeroKilometreDuty(job),false);
  assert.equal(isZeroKilometreDuty(job,true),true);
}
console.log(`PASS all 52 stored masters load; ${diagramDays} current diagram/day lookups and ASY photo kilometres work; ${extraDiagrams} unused diagrams remain; other defunct distances stay unknown`);
