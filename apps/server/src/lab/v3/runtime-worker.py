"""Long-lived local JSON-lines inference. No network or model code downloads."""
import sys,json,hashlib,time
from pathlib import Path
root=Path(sys.argv[1]).resolve()
runtime=root/'experiments'/'arsm-training'/'.runtime'
sys.path.insert(0,str(runtime/'python'))
def emit(value):
    sys.stdout.buffer.write((json.dumps(value,ensure_ascii=False)+'\n').encode('utf-8'));sys.stdout.buffer.flush()
try:
    import numpy as np
    import onnxruntime as ort
    from tokenizers import Tokenizer
    directory=runtime/'nli-model'
    manifest=json.loads((directory/'manifest.json').read_bytes())
    for entry in manifest['files']:
        if hashlib.sha256((directory/entry['name']).read_bytes()).hexdigest()!=entry['sha256']:raise ValueError('checkpoint integrity')
    config=json.loads((directory/'config.json').read_bytes())
    tokenizer=Tokenizer.from_file(str(directory/'tokenizer.json'));tokenizer.enable_truncation(max_length=384)
    settings=ort.SessionOptions();settings.intra_op_num_threads=2
    session=ort.InferenceSession(str(directory/'model.onnx'),sess_options=settings,providers=['CPUExecutionProvider'])
    names={item.name for item in session.get_inputs()}
    sys.path.insert(0,str(root/'apps'/'server'/'moc1'))
    from merge import predict_merge
    raw=(root/'apps'/'server'/'moc1'/'weights.json').read_bytes()
    if hashlib.sha256(raw).hexdigest()!='e1e13411eb3bb549c10a926bed93967bf6c275f42107274d3440570c139ed17e':raise ValueError('Moc1 checkpoint integrity')
    weights=json.loads(raw)
    version=manifest['model']+'@'+manifest['revision']+'/'+hashlib.sha256(raw).hexdigest()
    emit({'type':'ready','modelVersion':version,'loads':1,'maxTokens':384,'threads':2})
except Exception:
    emit({'type':'unavailable','reason':'LOCAL_CHECKPOINT_OR_RUNTIME_UNAVAILABLE'});sys.exit(1)
inferences=0
def predict(a,b):
    global inferences
    encoded=tokenizer.encode(a,b)
    values={'input_ids':np.asarray([encoded.ids],dtype=np.int64),'attention_mask':np.asarray([encoded.attention_mask],dtype=np.int64),'token_type_ids':np.asarray([encoded.type_ids],dtype=np.int64)}
    logits=session.run(None,{k:v for k,v in values.items() if k in names})[0][0]
    probability=np.exp(logits-np.max(logits));probability/=probability.sum()
    scores={config['id2label'][str(i)]:float(value) for i,value in enumerate(probability)}
    inferences+=1
    return {'label':max(scores,key=scores.get),'scores':scores,'truncated':len(encoded.ids)>=384}
for line in sys.stdin.buffer:
    try:
        if len(line)>512000:raise ValueError('payload')
        packet=json.loads(line)
        if len(packet.get('batch',[]))>4:raise ValueError('batch limit')
        for request in packet.get('batch',[]):
            started=time.perf_counter();cpu=time.process_time();observations=[]
            original=request['input']
            if any(not isinstance(text,str) or len(text)>6000 for text in original.values()):raise ValueError('text limit')
            for method in ['raw','normalized','context']:
                copy=request['copies'][method];directions=[predict(copy['source'],copy['target']),predict(copy['target'],copy['source'])]
                truncated=any(d['truncated'] for d in directions) or not request['contextComplete']
                relation='UNKNOWN' if truncated else 'CONTRADICTORY' if any(d['label']=='contradiction' for d in directions) else 'EQUIVALENT' if all(d['label']=='entailment' for d in directions) else 'UNKNOWN'
                observations.append({'inputHash':request['inputHash'],'analysisHash':request['representations'][method],'source':'nli-'+method,'modelVersion':version,'relation':relation,'prediction':relation,'truncated':truncated,'details':{'directions':directions,'calibrated':False,'runtime':True}})
            result=predict_merge(original['base'],original['source'],original['target'],np.asarray(weights['pair']['weights']),weights['passages'])
            kind=result.get('kind','unknown');labels={'bo_sung':'COMPLEMENTARY','trung_y':'EQUIVALENT','so_lieu':'CONTRADICTORY','xoa_sua':'AMBIGUOUS'}
            observations.append({'inputHash':request['inputHash'],'source':'moc1','modelVersion':version,'relation':labels.get(kind,'UNKNOWN'),'prediction':kind,'details':{'suggestion':result.get('candidate'),'kind':kind,'mapping':'kind-to-relation-hypothesis-v1','runtime':True}})
            emit({'type':'result','id':request['id'],'observations':observations,'truncated':any(o.get('truncated') for o in observations),'latencyMs':(time.perf_counter()-started)*1000,'cpuMs':(time.process_time()-cpu)*1000,'inferences':inferences,'loads':1})
    except Exception:
        emit({'type':'error','id':request.get('id') if 'request' in locals() else None,'reason':'LOCAL_INFERENCE_FAILED'})
