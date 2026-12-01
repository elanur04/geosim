"""Reproduce an existing validation gap without writing the user's database."""
import json
from pathlib import Path
import unittest
from regions import validate_collection

class AuditValidation(unittest.TestCase):
    def test_negative_floors_are_currently_accepted(self):
        data = {'type':'FeatureCollection','meta':{'bounds':{'west':28,'south':40,'east':30,'north':42}},'features':[
            {'type':'Feature','id':'audit-building','properties':{'type':'building','floors':-2,'floors_source':'manual'},
             'geometry':{'type':'Polygon','coordinates':[[[29,41],[29.001,41],[29.001,41.001],[29,41]]]}}
        ]}
        value = validate_collection(data)['features'][0]['properties']['floors']
        result={'id':'QA-24','observed':'Backend accepts negative manual floor count','reproduced':value == -2,'acceptedFloors':value}
        (Path(__file__).parent/'backend-validation-check.json').write_text(json.dumps(result,indent=2),encoding='utf-8')
        self.assertEqual(value, -2, 'This audit records the current defect; after a fix update this check to expect 422.')
