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
