import {describe,it,expect} from 'vitest';
import {findTextMatches} from './pdfSearch';
describe('PDF literal search offsets',()=>{
  it('matches literal punctuation and case without running a user expression',()=>{
    expect(findTextMatches('A.b aXb a.B','a.b')).toEqual([{start:0,end:3},{start:8,end:11}]);
    expect(findTextMatches('[abc] .* [abc]','[abc]')).toHaveLength(2);
  });
  it('retains original Unicode offsets and limits repetitive results',()=>{
    expect(findTextMatches('😀中文 中文','中文')).toEqual([{start:2,end:4},{start:5,end:7}]);
    expect(findTextMatches('aaaaa','a',2)).toEqual([{start:0,end:1},{start:1,end:2}]);
    expect(findTextMatches('abc','')).toEqual([]);
  });
});
