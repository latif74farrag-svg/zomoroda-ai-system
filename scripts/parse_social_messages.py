import json, re, pathlib, sys

def parse(file_path):
    text = pathlib.Path(file_path).read_text(encoding='utf8')
    sections = re.split(r'^###\s+(\w+)', text, flags=re.MULTILINE)
    # sections will be ['', 'WhatsApp', 'content', 'Facebook', 'content', ...]
    result = {}
    i = 1
    while i < len(sections):
        platform = sections[i].strip().lower()
        content = sections[i+1]
        # extract bullet lines starting with digit.
        msgs = re.findall(r'^\d+\.\s+(.*)', content, flags=re.MULTILINE)
        result[platform] = msgs
        i += 2
    return result

if __name__ == '__main__':
    data = parse(sys.argv[1])
    print(json.dumps(data, ensure_ascii=False, indent=2))
