"""Decode the verified member fields in chat_room.ext_buffer; no heuristic names."""
def fields(data):
    if not isinstance(data, bytes) or len(data) > 8_000_000:
        raise ValueError('Invalid member buffer')
    def varint(index):
        value = 0
        for shift in range(0, 70, 7):
            if index >= len(data):
                break
            byte = data[index]; index += 1
            value |= (byte & 127) << shift
            if byte < 128:
                return value, index
        raise ValueError('Truncated varint')
    index = 0
    while index < len(data):
        tag, index = varint(index)
        number, wire = tag >> 3, tag & 7
        if not number:
            raise ValueError('Invalid field')
        if wire == 0:
            value, index = varint(index)
        elif wire in (1, 2, 5):
            if wire == 2:
                length, index = varint(index)
            else:
                length = 8 if wire == 1 else 4
            if index + length > len(data):
                raise ValueError('Truncated field')
            value = data[index:index+length]; index += length
        else:
            raise ValueError('Unsupported wire type')
        yield number, value

def room_members(connection):
    for room, buffer in connection.execute('SELECT username,ext_buffer FROM chat_room'):
        try:
            rows = []
            for number, value in fields(buffer):
                if number != 1 or not isinstance(value, bytes):
                    continue
                member = dict(fields(value))
                username = member.get(1, b'').decode('utf-8')
                name = member.get(2, b'').decode('utf-8')
                if username and len(username) <= 256 and '\0' not in username + name:
                    rows.append({'username':username, 'name':name[:256], 'room_id':room})
            yield from rows
        except (ValueError, AttributeError):
            continue
