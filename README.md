# SmartPlay — servidor pessoal Stremio

Proxy autenticado para o servidor oficial Stremio v4.21.1, obtido do distribuidor oficial durante a construção da imagem e verificado por SHA-256. Utiliza o motor torrent-stream interno do Stremio, DHT, trackers padrão, FFmpeg e HLS v2. Não contém uma redistribuição do servidor compilado.

Uso exclusivamente com mídia autorizada; não exponha o servidor Stremio sem o proxy. Chave SMARTPLAY_TOKEN é uma variável secreta, nunca no Git. Apenas um torrent de cada vez. Para o plano gratuito, a capacidade, latência de primeira abertura, tráfego e transcodificação são limitados; não é uma hospedagem de produção.

Configuração: Docker, porta PORT, healthcheck /healthz. Primeira abertura inicia o serviço. A API /v1/{token}/prepare/{hash}/{index}/{season}/{episode} retorna waiting enquanto o motor obtém metadados, ready com um ticket ou error; /v1/{token}/play/{ticket}/direct e /master.m3u8 reproduzem a mídia. Os links não permitem URLs arbitrárias, acesso ao sistema de arquivos, proxy aberto ou endpoints administrativos do Stremio.
