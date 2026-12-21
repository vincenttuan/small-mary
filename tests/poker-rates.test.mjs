import {test} from 'node:test';
import assert from 'node:assert/strict';
import {previewRate,validCurve} from '../js/poker-rates.js';
test('7PK monitor displays the same interpolated public percentages as the game',()=>{
 const rates=[10,20,50,80];
 for(const [credits,expected] of [[0,0],[9999999,0],[10000000,10],[20000000,12.5],[49999999,19.99],[50000000,20],[125000000,35],[200000000,50],[1100000000,65],[2000000000,80],[9000000000,80]])assert.equal(previewRate(credits,rates),expected);
 assert.equal(previewRate(30000000,[0,10,40,100]),5);
});
test('7PK monitor rejects invalid inputs including unsorted percentages',()=>{
 for(const bad of [[1,2,3],null,[-1,0,0,0],[0,0,0,101],[10,5,10,20],[10.2,20,30,40],['1',2,3,4]])assert.equal(validCurve(bad),false);
 for(const good of [[0,0,0,0],[1,2,3,4],[0,5,50,100]])assert.equal(validCurve(good),true);
});
