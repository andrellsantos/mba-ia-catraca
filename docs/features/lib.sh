# Biblioteca dos contratos de aceite (docs/features/*/contrato.md).
# Uso: na raiz do checkout, `. docs/features/lib.sh` no início de cada item.
# O estado entre itens (portas, TAG, ids de evento, cookies) fica em arquivos de $J,
# nunca em variáveis ou funções do shell, porque cada item pode rodar numa chamada nova.

J=/tmp/catraca-aval-$(printf %s "$(basename "$PWD")" | tr -c 'A-Za-z0-9._-' _)
mkdir -p "$J"

# Valores exportados na chamada vencem; sem eles vale o que `fresh` gravou em $J/env.
_cp=${CATRACA_PORT-}; _cn=${COMPOSE_PROJECT_NAME-}
[ ! -f "$J/env" ] || . "$J/env"
[ -z "$_cp" ] || export CATRACA_PORT=$_cp
[ -z "$_cn" ] || export COMPOSE_PROJECT_NAME=$_cn
_url() { WEB=http://localhost:${CATRACA_PORT:-4310}; PROJ=${COMPOSE_PROJECT_NAME:-catraca}; }
_url

[ -f "$J/tag" ] || echo $RANDOM$RANDOM > "$J/tag"
TAG=$(cat "$J/tag")
[ ! -f "$J/ids" ] || . "$J/ids"

# fresh: começa uma avaliação nova (apaga $J, sorteia TAG e grava as portas da chamada).
fresh() {
  rm -rf "$J"; mkdir -p "$J"; unset CATRACA_PORT COMPOSE_PROJECT_NAME $(compgen -A variable | grep -E '^[ER][0-9]+$')
  [ -z "$_cp" ] || { export CATRACA_PORT=$_cp; echo "export CATRACA_PORT=$_cp" >> "$J/env"; }
  [ -z "$_cn" ] || { export COMPOSE_PROJECT_NAME=$_cn; echo "export COMPOSE_PROJECT_NAME=$_cn" >> "$J/env"; }
  _url; echo $RANDOM$RANDOM > "$J/tag"; TAG=$(cat "$J/tag")
}

# Datas no fuso -03:00, sem depender do fuso da máquina nem do date GNU.
day() { node -e "console.log(new Date(Date.now()+($1)*864e5-108e5).toISOString().slice(0,10))"; }   # AAAA-MM-DD daqui a $1 dias
brt() { node -e "console.log(new Date(Date.now()+($1)*36e5-108e5).toISOString().slice(0,16))"; }    # AAAA-MM-DDTHH:mm daqui a $1 horas
br() { local d; d=$(day "$1"); echo "${d:8:2}/${d:5:2}/${d:0:4}"; }                                    # dd/mm/aaaa daqui a $1 dias
NEXT=$(day 35)T20:00; NEXT2=$(day 36)T20:00; PAST=$(day -1)T20:00

# login NOME EMAIL [SENHA]: grava o cookie em $J/NOME.jar e imprime o status. Sem senha usa a da seed.
login() { curl -s -c "$J/$1.jar" -o /dev/null -w '%{http_code}\n' --data-urlencode "email=$2" --data-urlencode "password=${3-catraca123}" "$WEB/login"; }
logins() { login a org.a@catraca.test; login b org.b@catraca.test; login p participante@catraca.test; }

# mkevent JAR NOME LOTAÇÃO PREÇO DATA e edev JAR ID NOME LOCAL LOTAÇÃO PREÇO DATA: imprimem "status redirecionamento"
# (mkevent) ou o status (edev) e deixam o corpo da resposta em $J/last.html.
mkevent() { curl -s -b "$J/$1.jar" -o "$J/last.html" -w '%{http_code} %{redirect_url}\n' --data-urlencode "name=$2" --data-urlencode "venue=Bar $TAG" -d "capacity=$3" -d "price=$4" --data-urlencode "startsAt=$5" "$WEB/org/events"; }
edev() { curl -s -b "$J/$1.jar" -o "$J/last.html" -w '%{http_code}\n' --data-urlencode "name=$3" --data-urlencode "venue=$4" -d "capacity=$5" -d "price=$6" --data-urlencode "startsAt=$7" "$WEB/org/events/$2"; }

# q "SQL": consulta no banco do produto (um valor por linha, sem cabeçalho).
q() { docker compose exec -T db psql -U postgres -tAc "$1" | tr -d '\r'; }

# keep NOME VALOR: define a variável e a grava em $J/ids para os próximos itens.
keep() { eval "$1=$2"; echo "$1=$2" >> "$J/ids"; }

# --- Compra e gateway (contrato de F3 em diante) ---

# pubev VAR NOME LOTAÇÃO PREÇO: o organizador A cria e publica um evento (data $NEXT) e guarda o id em VAR (via keep).
# Imprime "status-da-publicação id". Exige o cookie de A (logins).
pubev() { local r s; r=$(mkevent a "$2" "$3" "$4" "$NEXT"); r=${r##*/}; s=$(curl -s -b "$J/a.jar" -o /dev/null -w '%{http_code}' -X POST "$WEB/org/events/$r/publish"); keep "$1" "$r"; echo "$s $r"; }

# newp NOME: cadastra um participante novo pela interface (cookie em $J/NOME.jar, e-mail em $J/NOME.email) e imprime o status.
newp() { local n=u$RANDOM$RANDOM; echo "$n@example.com" > "$J/$1.email"; curl -s -c "$J/$1.jar" -o /dev/null -w '%{http_code}\n' --data-urlencode "name=Part $n" --data-urlencode "email=$n@example.com" -d 'password=x12345' "$WEB/signup"; }

# buy JAR EVENTO CARTÃO: compra pela vitrine. Imprime "status redirecionamento", deixa o corpo em $J/last.html,
# o instante de início (ms) em $J/JAR.t0 e a duração da resposta (ms) em $J/JAR.dt. Usa date GNU (%3N): Git Bash e Linux.
buy() { local t; t=$(date +%s%3N); echo "$t" > "$J/$1.t0"; curl -s -b "$J/$1.jar" -o "$J/last.html" -w '%{http_code} %{redirect_url}\n' -d "cardNumber=$3" "$WEB/events/$2/purchase"; echo $(( $(date +%s%3N) - t )) > "$J/$1.dt"; }

# mine JAR: rótulo do primeiro ingresso em "Meus ingressos" (use participantes novos, com um ingresso só, nos itens cronometrados).
mine() { curl -s -b "$J/$1.jar" "$WEB/me/tickets" | grep -oE 'pendente|confirmado|recusado|cancelado|estornado' | head -1; }

# espera JAR RÓTULO LIMITE_S: consulta "Meus ingressos" a cada 0,1 s até o rótulo aparecer ou passar o limite,
# contando desde o início da última compra de JAR. Imprime "rótulo-visto ms".
espera() { local t0 l n; t0=$(cat "$J/$1.t0"); while :; do l=$(mine "$1"); n=$(date +%s%3N); [ "$l" = "$2" ] && break; [ $((n-t0)) -lt $(($3*1000)) ] || break; sleep 0.1; done; echo "$l $((n-t0))"; }

# aos JAR S: espera até S segundos depois do início da última compra de JAR e imprime "rótulo-visto ms".
aos() { local t0 w; t0=$(cat "$J/$1.t0"); w=$((t0+$2*1000-$(date +%s%3N))); [ $w -le 0 ] || sleep "$((w/1000)).$(printf %03d $((w%1000)))"; echo "$(mine "$1") $(( $(date +%s%3N) - t0 ))"; }

# rajada VAR LOTAÇÃO N: evento novo publicado (id em VAR) e N compras simultâneas, de N participantes distintos (r1..rN),
# disparadas por um único processo curl em paralelo, com o cartão 0001. Imprime as contagens por status e do banco.
rajada() {
  local i e c2 c4; pubev "$1" "$1-$TAG" "$2" 100,00 > /dev/null; e=$(eval echo "\$$1")
  for i in $(seq "$3"); do [ -f "$J/r$i.jar" ] || newp "r$i" > /dev/null; done
  # caminhos relativos dentro do arquivo de configuração: o curl nativo do Windows não entende /tmp
  ( cd "$J" && rm -f rj*.out && : > rj.cfg &&
    for i in $(seq "$3"); do [ "$i" = 1 ] || echo next >> rj.cfg
      printf 'url = "%s/events/%s/purchase"\ncookie = "r%s.jar"\ndata = "cardNumber=4000000000000001"\noutput = "rj%s.out"\nwrite-out = "%%{http_code}\\n"\n' "$WEB" "$e" "$i" "$i" >> rj.cfg; done
    curl -s -Z --parallel-max "$3" --parallel-immediate -K rj.cfg | tr -d '\r' > rj.codes )
  c2=$(grep -c '^302$' "$J/rj.codes"); c4=$(grep -c '^409$' "$J/rj.codes")
  echo "302=$c2 409=$c4 outros=$(( $3 - c2 - c4 )) esgotados=$(grep -l 'Ingressos esgotados' "$J"/rj*.out 2>/dev/null | wc -l | tr -d ' ') banco=$(q "select count(*) from tickets where event_id='$e'") ocupadas=$(q "select count(*) from tickets where event_id='$e' and status in ('pending','confirmed')")"
}

# lin ARQUIVO TERMO...: número de linhas do arquivo que contêm todos os termos (texto literal, sem regex).
lin() { local f=$1 l k=0 t ok; shift; while IFS= read -r l; do ok=1; for t in "$@"; do [[ $l == *"$t"* ]] || { ok=0; break; }; done; k=$((k+ok)); done < "$f"; echo $k; }

# --- API de parceiros (contrato de F4) ---

# chave: chave de parceiro lida do ambiente do app (consulta o container). key: a mesma, guardada em $J/key para chamadas repetidas.
chave() { docker compose exec -T app printenv PARTNER_API_KEY | tr -d '\r\n'; }
key() { [ -s "$J/key" ] || chave > "$J/key"; cat "$J/key"; }

# _api MÉTODO CAMINHO [CORPO [CHAVE]]: chama /api/partner/CAMINHO. CHAVE omitida ou vazia = chave do ambiente; "-" = sem o cabeçalho.
# Deixa o corpo da resposta em $J/api.json, o status em $AS e a duração em milissegundos em $J/api.dt.
_api() {
  local m=$1 p=$2 b=${3-} k=${4-} a=() t
  # a chave é buscada (docker compose exec) antes de t, para a duração medida não incluir essa busca
  [ "$k" = - ] || { k=${k:-$(key)}; a+=(-H "X-Api-Key: $k"); }
  [ -z "$b" ] || a+=(-H 'Content-Type: application/json' -d "$b")
  t=$(date +%s%3N)
  AS=$(curl -s -X "$m" "${a[@]}" -o "$J/api.json" -w '%{http_code}' "$WEB/api/partner$p")
  echo $(( $(date +%s%3N) - t )) > "$J/api.dt"
}
# api: imprime "corpo status". apis: imprime só o status.
api() { _api "$@"; echo "$(cat "$J/api.json") $AS"; }
apis() { _api "$@"; echo "$AS"; }

# jget EXPR: avalia a expressão JavaScript EXPR sobre o corpo JSON da última chamada (variável j) e imprime o resultado.
jget() { ( cd "$J" && node -e "const j=JSON.parse(require('fs').readFileSync('api.json','utf8'));console.log($1)" ); }

# seats EVENTO: availableSeats do evento na listagem da API (undefined se ele não estiver na listagem).
seats() { _api GET /events; jget "j.find(e=>e.id==='$1')?.availableSeats"; }

# abuy NOME EVENTO CARTÃO [EMAIL]: compra pela API. Imprime "status ticketId" e guarda o id em $J/NOME.tid e o instante de início (ms) em $J/NOME.t0.
abuy() { local em=${4:-$1-$TAG@example.com}; key > /dev/null; date +%s%3N > "$J/$1.t0"; _api POST "/events/$2/purchases" "{\"buyerEmail\":\"$em\",\"cardNumber\":\"$3\"}"; jget 'j.ticketId' > "$J/$1.tid"; echo "$AS $(cat "$J/$1.tid")"; }

# ast NOME: status do ingresso comprado por abuy NOME, pela API. acod NOME: código desse ingresso, lido do banco.
ast() { curl -s -H "X-Api-Key: $(key)" "$WEB/api/partner/tickets/$(cat "$J/$1.tid")" | grep -oE '"status":"[a-z]+"' | cut -d'"' -f4; }
acod() { q "select code from tickets where id='$(cat "$J/$1.tid")'"; }

# aespera NOME STATUS LIMITE_S e aaos NOME S: o mesmo que espera e aos, para ingressos comprados com abuy (consulta pela API a cada 0,1 s).
aespera() { local t0 l n; t0=$(cat "$J/$1.t0"); while :; do l=$(ast "$1"); n=$(date +%s%3N); [ "$l" = "$2" ] && break; [ $((n-t0)) -lt $(($3*1000)) ] || break; sleep 0.1; done; echo "$l $((n-t0))"; }
aaos() { local t0 w; t0=$(cat "$J/$1.t0"); w=$((t0+$2*1000-$(date +%s%3N))); [ $w -le 0 ] || sleep "$((w/1000)).$(printf %03d $((w%1000)))"; echo "$(ast "$1") $(( $(date +%s%3N) - t0 ))"; }

# rajapi VAR LOTAÇÃO N: evento novo publicado (id em VAR) e N compras simultâneas pela API, em um único processo curl paralelo, com o cartão 0001.
# Imprime as contagens por status e do banco.
rajapi() {
  local i e k c2 c4; pubev "$1" "$1-$TAG" "$2" 100,00 > /dev/null; e=$(eval echo "\$$1"); k=$(key)
  # caminhos relativos dentro do arquivo de configuração: o curl nativo do Windows não entende /tmp
  ( cd "$J" && rm -f ra*.out && : > ra.cfg &&
    for i in $(seq "$3"); do [ "$i" = 1 ] || echo next >> ra.cfg
      printf 'url = "%s/api/partner/events/%s/purchases"\nheader = "X-Api-Key: %s"\nheader = "Content-Type: application/json"\ndata = "{\\"buyerEmail\\":\\"r%s@example.com\\",\\"cardNumber\\":\\"4000000000000001\\"}"\noutput = "ra%s.out"\nwrite-out = "%%{http_code}\\n"\n' "$WEB" "$e" "$k" "$i" "$i" >> ra.cfg; done
    curl -s -Z --parallel-max "$3" --parallel-immediate -K ra.cfg | tr -d '\r' > ra.codes )
  c2=$(grep -c '^202$' "$J/ra.codes"); c4=$(grep -c '^409$' "$J/ra.codes")
  echo "202=$c2 409=$c4 outros=$(( $3 - c2 - c4 )) sold_out=$(grep -l '"error":"sold_out"' "$J"/ra*.out 2>/dev/null | wc -l | tr -d ' ') banco=$(q "select count(*) from tickets where event_id='$e'") ocupadas=$(q "select count(*) from tickets where event_id='$e' and status in ('pending','confirmed')")"
}

# --- Operação do evento (contrato de F5) ---

# cod NOME: código do ingresso mais novo do participante NOME (criado por newp).
cod() { q "select t.code from tickets t join users u on u.id=t.user_id where u.email='$(cat "$J/$1.email")' order by t.created_at desc limit 1"; }

# ck JAR EVENTO CÓDIGO: check-in pela página de gestão. Imprime "status mensagem"; a mensagem é a do elemento id="checkin-resultado" (vazia se ele não existir).
ck() { local s f="$J/ck.$$.$RANDOM.html"; s=$(curl -s -b "$J/$1.jar" -o "$f" -w '%{http_code}' --data-urlencode "code=$3" "$WEB/org/events/$2/checkin"); echo "$s $(sed -n 's/.*id="checkin-resultado"[^>]*>\([^<]*\)<.*/\1/p' "$f")"; rm -f "$f"; }

# painel JAR EVENTO: as seis métricas do painel em uma linha, na ordem da página (vazia se a página não tiver painel).
painel() { curl -s -b "$J/$1.jar" "$WEB/org/events/$2" | grep -oE '(Confirmados|Pendentes|Check-ins|Vagas disponíveis|Receita|Estornados): [^<]*' | tr -d '\r' | tr '\n' ' ' | sed 's/ $//'; echo; }

# cancela JAR EVENTO [NOME...]: cancela o evento pela página de gestão e imprime "status redirecionamento".
# Grava o instante do cancelamento em $J/NOME.t0 de cada NOME, para espera e aespera contarem a partir dele.
cancela() { local j=$1 e=$2 n t; shift 2; t=$(date +%s%3N); for n in "$@"; do echo "$t" > "$J/$n.t0"; done; curl -s -b "$J/$j.jar" -o "$J/last.html" -w '%{http_code} %{redirect_url}\n' -X POST "$WEB/org/events/$e/cancel"; }

# vencidos EVENTO: espera (até 50 s) o instante de resposta do gateway de todos os ingressos do evento passar, mais 1 s para o laço rodar.
# Imprime "a-vencer=N", o número de ingressos cujo instante ainda não passou.
vencidos() { local i n; for i in $(seq 50); do n=$(q "select count(*) from tickets where event_id='$1' and gateway_due_at > now()"); [ "$n" = 0 ] && break; sleep 1; done; sleep 1; echo "a-vencer=$(q "select count(*) from tickets where event_id='$1' and gateway_due_at > now()")"; }
